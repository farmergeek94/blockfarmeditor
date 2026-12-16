using BlockFarmEditor.Umbraco.Core.Interfaces;
using BlockFarmEditor.Umbraco.Library.Services;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Umbraco.Cms.Core.Cache;
using Umbraco.Cms.Core.Models;
using Umbraco.Cms.Core.Models.Blocks;
using Umbraco.Cms.Core.Models.Editors;
using Umbraco.Cms.Core.Models.PublishedContent;
using Umbraco.Cms.Core.PropertyEditors;
using Umbraco.Cms.Core.PropertyEditors.ValueConverters;
using Umbraco.Cms.Core.PublishedCache;
using Umbraco.Cms.Core.Serialization;
using Umbraco.Cms.Core.Services;
using Umbraco.Cms.Infrastructure.Serialization;

namespace BlockFarmEditor.Umbraco.Tests.Helpers;

/// <summary>
/// Mocks for the Umbraco services the block pipeline talks to, the real Umbraco JSON serializer, and a real
/// <see cref="BlockPropertyValueMapper"/> wired to them.
/// </summary>
/// <remarks>
/// Published blocks go through Umbraco's real <see cref="BlockEditorConverter"/>, up to the published cache's
/// <see cref="IBlockElementService"/>, which is replaced by one that records what it was asked to build.
/// </remarks>
internal sealed class BlockFarmServiceProvider
{
    public Mock<IPublishedContentTypeCache> PublishedContentTypeCache { get; } = new();
    public Mock<IBlockElementService> BlockElementService { get; } = new();
    public Mock<ILanguageService> LanguageService { get; } = new();
    public Mock<IContentTypeService> ContentTypeService { get; } = new();
    public Mock<IDataTypeService> DataTypeService { get; } = new();
    public Mock<IDataTypeConfigurationCache> DataTypeConfigurationCache { get; } = new();
    public Mock<IBlockDefinitionService> BlockDefinitionService { get; } = new();
    public List<IDataEditor> DataEditors { get; } = [];
    public List<ContentPropertyData> FromEditorCalls { get; } = [];

    /// <summary>The languages of the site, the first one being the default.</summary>
    public List<string> Languages { get; } = ["en-US"];

    /// <summary>What the published cache was asked to build, in order.</summary>
    public List<(IPublishedElement Owner, BlockItemData Data, bool? Preview)> BuiltElements { get; } = [];

    /// <summary>The content that holds the blocks, like the page.</summary>
    public IPublishedElement Owner { get; }
    public IJsonSerializer JsonSerializer { get; } = new SystemTextJsonSerializer(new DefaultJsonSerializerEncoderFactory());

    private readonly Lazy<IServiceProvider> _provider;
    private readonly Lazy<BlockPropertyValueMapper> _mapper;

    public BlockFarmServiceProvider(Action<IServiceCollection>? configure = null)
    {
        BlockDefinitionService.Setup(x => x.GetConfigMaps()).Returns([]);
        Owner = NewOwner();

        LanguageService.Setup(x => x.GetDefaultIsoCodeAsync()).ReturnsAsync(() => Languages[0]);
        LanguageService.Setup(x => x.GetAllAsync()).ReturnsAsync(() => [.. Languages.Select(Language)]);
        BlockElementService
            .Setup(x => x.BuildElementAsync(It.IsAny<IPublishedElement>(), It.IsAny<BlockItemData>(), It.IsAny<bool?>()))
            .ReturnsAsync((IPublishedElement owner, BlockItemData data, bool? preview) =>
            {
                BuiltElements.Add((owner, data, preview));
                return Element(data);
            });

        _provider = new Lazy<IServiceProvider>(() =>
        {
            var services = new ServiceCollection();
            services.AddSingleton(typeof(ILogger<>), typeof(NullLogger<>));
            services.AddSingleton(DataTypeService.Object);
            services.AddSingleton(BlockDefinitionService.Object);
            services.AddSingleton(JsonSerializer);
            configure?.Invoke(services);
            return services.BuildServiceProvider();
        });

        _mapper = new Lazy<BlockPropertyValueMapper>(() => new BlockPropertyValueMapper(
            Provider,
            ContentTypeService.Object,
            PublishedContentTypeCache.Object,
            BlockEditorConverter(),
            LanguageService.Object,
            new PropertyEditorCollection(new DataEditorCollection(() => DataEditors)),
            DataTypeConfigurationCache.Object,
            Mock.Of<IConfigurationEditorJsonSerializer>(),
            BlockDefinitionService.Object,
            NullLogger<BlockPropertyValueMapper>.Instance));
    }

    public IServiceProvider Provider => _provider.Value;

    public BlockPropertyValueMapper Mapper => _mapper.Value;

    /// <summary>
    /// Installs a property editor whose value editor echoes values (optionally transformed) and records what
    /// it was handed in <see cref="FromEditorCalls"/>.
    /// </summary>
    public Mock<IDataEditor> AddEditor(string alias, string valueType = ValueTypes.String, Func<object?, object?>? fromEditor = null, Func<object?, object?>? toEditor = null)
    {
        var valueEditor = new Mock<IDataValueEditor>();
        valueEditor.SetupGet(x => x.ValueType).Returns(valueType);
        valueEditor
            .Setup(x => x.FromEditor(It.IsAny<ContentPropertyData>(), It.IsAny<object?>()))
            .Returns((ContentPropertyData data, object? _) =>
            {
                FromEditorCalls.Add(data);
                return (fromEditor ?? (value => value))(data.Value);
            });
        valueEditor
            .Setup(x => x.ToEditor(It.IsAny<IProperty>(), It.IsAny<string?>(), It.IsAny<string?>()))
            .Returns((IProperty property, string? _, string? _) => (toEditor ?? (value => value))(property.GetValue()));

        var editor = new Mock<IDataEditor>();
        editor.SetupGet(x => x.Alias).Returns(alias);
        editor.Setup(x => x.GetValueEditor()).Returns(valueEditor.Object);
        DataEditors.Add(editor.Object);
        return editor;
    }

    /// <summary>Registers a backoffice content type, which is what editor/stored value mapping works from.</summary>
    public Mock<IContentType> AddContentType(string alias, params IPropertyType[] propertyTypes)
    {
        var contentType = UmbracoModels.ContentType(alias, noGroupPropertyTypes: propertyTypes);
        ContentTypeService.Setup(x => x.Get(contentType.Object.Key)).Returns(contentType.Object);
        return contentType;
    }

    /// <summary>Registers a published element type, which is what building published blocks works from.</summary>
    public Guid AddPublishedElementType(params string[] propertyAliases) =>
        AddPublishedElementType([.. propertyAliases.Select(alias => (alias, UmbracoModels.TextBoxEditorAlias))]);

    public Guid AddPublishedElementType(params (string Alias, string EditorAlias)[] properties) =>
        AddPublishedElementType([.. properties.Select(x => PublishedPropertyType(x.Alias, x.EditorAlias))]);

    public Guid AddPublishedElementType(params IPublishedPropertyType[] propertyTypes)
    {
        var key = Guid.NewGuid();
        var contentType = new Mock<IPublishedContentType>();
        contentType.SetupGet(x => x.Key).Returns(key);
        contentType.SetupGet(x => x.Alias).Returns("element" + key.ToString("N"));
        contentType.SetupGet(x => x.ItemType).Returns(PublishedItemType.Element);
        contentType.SetupGet(x => x.IsElement).Returns(true);
        contentType.SetupGet(x => x.PropertyTypes).Returns(propertyTypes);
        contentType
            .Setup(x => x.GetPropertyType(It.IsAny<string>()))
            .Returns((string alias) => propertyTypes.FirstOrDefault(x => x.Alias.Equals(alias, StringComparison.OrdinalIgnoreCase)));
        PublishedContentTypeCache.Setup(x => x.Get(PublishedItemType.Element, key)).Returns(contentType.Object);
        return key;
    }

    /// <summary>Content of a type with the given variance, to build blocks as part of.</summary>
    public static IPublishedElement NewOwner(ContentVariation variations = ContentVariation.Nothing)
    {
        var contentType = new Mock<IPublishedContentType>();
        contentType.SetupGet(x => x.Variations).Returns(variations);

        var owner = new Mock<IPublishedElement>();
        owner.SetupGet(x => x.Id).Returns(1234);
        owner.SetupGet(x => x.ContentType).Returns(contentType.Object);
        return owner.Object;
    }

    private BlockEditorConverter BlockEditorConverter()
    {
        var variationContextAccessor = Mock.Of<IVariationContextAccessor>();
        return new BlockEditorConverter(
            PublishedContentTypeCache.Object,
            Mock.Of<IPublishedModelFactory>(),
            variationContextAccessor,
            new BlockEditorVarianceHandler(LanguageService.Object, ContentTypeService.Object, variationContextAccessor),
            BlockElementService.Object);
    }

    private ILanguage Language(string isoCode)
    {
        var language = new Mock<ILanguage>();
        language.SetupGet(x => x.IsoCode).Returns(isoCode);
        language.SetupGet(x => x.IsDefault).Returns(isoCode == Languages[0]);
        return language.Object;
    }

    // Stands in for the element the published cache builds: its properties hold the source values they were handed.
    private IPublishedElement Element(BlockItemData data)
    {
        var contentType = PublishedContentTypeCache.Object.Get(PublishedItemType.Element, data.ContentTypeKey)!;
        var properties = contentType.PropertyTypes
            .Select(propertyType =>
            {
                var property = new Mock<IPublishedProperty>();
                property.SetupGet(x => x.Alias).Returns(propertyType.Alias);
                property.SetupGet(x => x.PropertyType).Returns(propertyType);
                property
                    .Setup(x => x.GetSourceValue(It.IsAny<string?>(), It.IsAny<string?>()))
                    .Returns(data.Values.FirstOrDefault(x => x.Alias == propertyType.Alias)?.Value);
                return property.Object;
            })
            .ToList();

        var element = new Mock<IPublishedElement>();
        element.SetupGet(x => x.Key).Returns(data.Key);
        element.SetupGet(x => x.ContentType).Returns(contentType);
        element.SetupGet(x => x.Properties).Returns(properties);
        element.Setup(x => x.GetProperty(It.IsAny<string>())).Returns((string alias) => properties.FirstOrDefault(x => x.Alias.Equals(alias, StringComparison.OrdinalIgnoreCase)));
        return element.Object;
    }

    public static IPublishedPropertyType PublishedPropertyType(string alias, string editorAlias = UmbracoModels.TextBoxEditorAlias, ContentVariation variations = ContentVariation.Nothing)
    {
        var propertyType = new Mock<IPublishedPropertyType>();
        propertyType.SetupGet(x => x.Alias).Returns(alias);
        propertyType.SetupGet(x => x.EditorAlias).Returns(editorAlias);
        propertyType.SetupGet(x => x.Variations).Returns(variations);
        propertyType.SetupGet(x => x.CacheLevel).Returns(PropertyCacheLevel.Element);
        propertyType.SetupGet(x => x.DeliveryApiCacheLevel).Returns(PropertyCacheLevel.Element);
        propertyType.SetupGet(x => x.DeliveryApiCacheLevelForExpansion).Returns(PropertyCacheLevel.Element);
        return propertyType.Object;
    }
}
