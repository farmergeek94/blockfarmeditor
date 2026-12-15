---
name: build-blocks
description: Set up Block Farm Editor in an Umbraco site and build blocks for it - install the package, make a page type editable, add block areas to templates, create a block (element type, partial view or view component, block definition), build container blocks with nested block areas, and add custom property configuration. Use when working in an Umbraco project that references BlockFarmEditor.Umbraco and the task is to create, change or debug a block, a block area or the editor setup.
---

# Build blocks for Block Farm Editor

Block Farm Editor is a visual page editor for Umbraco. A template declares **block areas**; editors fill them with **blocks**. A block is an Umbraco element type, a Razor view that renders it, and a **block definition** that links the two.

The package major version follows the Umbraco major version: `BlockFarmEditor.Umbraco` 19.x is for Umbraco 19 and .NET 11. Check the version referenced in the site's `.csproj` before relying on anything version specific.

## Set up a site

1. Install the package:
   ```bash
   dotnet add package BlockFarmEditor.Umbraco
   ```
2. Register it in `Program.cs`, after `.AddComposers()`:
   ```csharp
   builder.CreateUmbracoBuilder()
       .AddBackOffice()
       .AddWebsite()
       .AddComposers()
       .AddBlockFarmEditor()
       .Build();
   ```
3. Import the tag helpers in `Views/_ViewImports.cshtml`:
   ```cshtml
   @addTagHelper *, BlockFarmEditor.Umbraco
   ```
4. Add `<register-block-farm></register-block-farm>` inside `<head>` in the layout. It outputs the editor's scripts in edit mode and nothing on the live site.
5. Make a page type editable: give its document type a property whose alias is exactly `blockfarmeditor_page_propertyeditor`, using a data type built on the **Block Farm Editor** property editor (editor alias `blockfarmeditor_page_propertyeditor`). The alias is fixed because the package finds the property by it. Putting the property on a composition lets several page types share it.

## Add block areas to a template

```cshtml
@inherits Umbraco.Cms.Web.Common.Views.UmbracoViewPage
@{
    Layout = "layout.cshtml";
}

<block-area identifier="banner"></block-area>
<div class="row">
    <div class="col-md-3"><block-area identifier="sidebar"></block-area></div>
    <div class="col-md-9"><block-area identifier="main"></block-area></div>
</div>
```

- `identifier` is required and case sensitive. Use each identifier once per page (the template together with its layout), and once per block view.
- **Do not rename an identifier that has content.** The content is stored against an id derived from the identifier, so the area's blocks stop rendering after a rename.
- To limit which blocks an area accepts, pass element type aliases to `allowed-blocks`:
  ```cshtml
  @{
      IEnumerable<string> allowedBlocks = ["bootstrapRow"];
  }
  <block-area identifier="container" allowed-blocks="@allowedBlocks"></block-area>
  ```
  This filters the editor's block picker. It is not enforced when content is saved another way.

## Build a block

### 1. Create the element type

Create an Umbraco element type and add its properties with ordinary data types. Its alias is how the rest of the system refers to the block: in `allowed-blocks`, and in the assembly attributes below.

### 2. Create the view

A partial view, by convention under `~/Views/Partials/`:

```cshtml
@{
    var alertClass = $"alert alert-{Model.AlertType}";
    if (Model.Dismissible)
    {
        alertClass += " alert-dismissible fade show";
    }
}

<div class="@alertClass" role="alert">
    @if (!string.IsNullOrWhiteSpace(Model.Title))
    {
        <h4 class="alert-heading">@Model.Title</h4>
    }
    @Html.Raw(Model.Content)
</div>
```

The model is the block's element. With the Models Builder it is the generated class for the element type, so `Model.Title` works; without a generated class it is an `IPublishedElement`, read with `Model.Value<string>("title")`. A view with no `@model` line gets a dynamic `Model`. Add `@model Alert` to get compile-time checking.

### 3. Create the block definition

In the backoffice, open the element type and switch to the **Definition** tab:

| Field | Value |
|---|---|
| Type | `Partial` or `View Component` |
| View Path | Path to the partial view, for example `~/Views/Partials/Blocks/Alert.cshtml`. Partial only. |
| Category | The group the block is listed under in the block picker |
| Enabled | Must be on for the block to be offered and rendered |

Definitions are stored in the database, not in code. See "Move definitions between environments" below.

#### With the MCP server

This plugin's `blockfarmeditor` MCP server manages definitions without the backoffice. Each tool finds the definition by the element type's alias, which is case sensitive.

| Tool | Arguments | What it does |
|---|---|---|
| `get-block-definitions` | `category`, `alias` (both optional) | Lists the enabled definitions |
| `create-block-definition` | `alias`, `category`, and `viewPath` for a partial. Optional `type` (`partial` or `viewcomponent`, default `partial`) and `enabled` (default `true`) | Creates the definition of an element type that has none |
| `update-block-definition` | `alias`, and any of `type`, `viewPath`, `category`, `enabled` | Changes only the values given. Also works on a disabled definition |
| `delete-block-definition` | `alias` | Deletes the definition. Cannot be undone |

- The element type and the view must exist first. These tools create neither.
- Create and update return the saved definition and `offered`. `offered: false` with a `note` means the definition was saved but the block is not in the picker: it is disabled, or no element type has that alias.
- Deleting a definition leaves the element type, the view and the saved page content alone, but pages that use the block stop rendering it. To take a block out of use and keep the definition, update it with `enabled: false`.
- Create, update and delete need an API user with access to the Settings section. Listing needs backoffice access only.

The server signs in as an Umbraco API user. Set `UMBRACO_BASE_URL`, `UMBRACO_CLIENT_ID` and `UMBRACO_CLIENT_SECRET` in the environment Claude Code starts in, and `NODE_EXTRA_CA_CERTS` for a site with a self-signed certificate.

### Option: render with a view component

Register the view component for the element type's alias with an assembly attribute, and set the definition's Type to `View Component`:

```csharp
[assembly: BlockFarmEditorDefinition("alert", ViewComponentType = typeof(AlertViewComponent))]

public class AlertViewComponent : ViewComponent
{
    public async Task<IViewComponentResult> InvokeAsync(Alert properties)
    {
        return View("AlertView", properties);
    }
}
```

How `InvokeAsync` (or `Invoke`) is called depends on its parameters:

| Parameters | What is passed |
|---|---|
| One | The block's model, whatever the parameter is named |
| More than one | The model's properties, matched to parameters by name |
| None | Nothing |

## Container blocks

A container is a block whose view has block areas of its own:

```cshtml
<div class="@Model.Container">
    <block-area identifier="container"></block-area>
</div>
```

When the number of areas depends on the block's data, build each identifier from something that does not change, such as the key of the item it belongs to:

```cshtml
@foreach (var column in Model.Columns)
{
    <div class="col">
        <block-area identifier="column-@(column.Content.Key.ToString("N").Substring(0, 8))"></block-area>
    </div>
}
```

Do not build an identifier from a loop index or a name: reordering or renaming would detach the content.

## Custom property configuration

To supply a property editor's configuration from code instead of from the data type, implement `IBlockFarmEditorConfig` and register it for one property of one block:

```csharp
[assembly: BlockFarmEditorConfiguration("badge", "badgeColor", typeof(BootstrapColorConfig))]

public class BootstrapColorConfig : IBlockFarmEditorConfig
{
    public Task<IEnumerable<BlockFarmEditorConfigItem>> GetItems()
    {
        return Task.FromResult<IEnumerable<BlockFarmEditorConfigItem>>([
            new() { Alias = "items", Value = new List<DropdownEditorConfigItem> { new("Primary", "primary"), new("Secondary", "secondary") } },
            new() { Alias = "multiple", Value = false }
        ]);
    }
}
```

- The arguments are the element type alias, the property alias, and the config class.
- Each item's `Alias` is a configuration key of that property editor. The example sets a dropdown's `items` and `multiple`.
- The class is created through dependency injection, so it can take services in its constructor.
- This does not work for Block List or Block Grid properties.

Types are in `BlockFarmEditor.Umbraco.Core.Attributes` and `BlockFarmEditor.Umbraco.Core.Models.ConfigModels`.

## Try a block

Open a page of an editable type in the backoffice and open its Block Farm Editor property. The visual editor loads the page in preview with `?preview=true&editmode=true`; edit mode only works in preview.

In preview, a block that throws while rendering shows the error in place. On the live site the error is hidden.

## Move definitions between environments

- **uSync** (recommended): install `BlockFarmEditor.USync`. Definitions and saved layouts are written to the uSync folder as `BlockFarmEditorDefinition` and `BlockFarmEditorLayout`.
- **Export and import**: from the **Block Farm Settings** dashboard in the Settings section.

## When something does not work

| Symptom | Check |
|---|---|
| `<block-area>` appears as a literal tag in the page source | `@addTagHelper *, BlockFarmEditor.Umbraco` is missing from `_ViewImports.cshtml` |
| The visual editor does not load | `<register-block-farm>` is missing from `<head>`, or the page is not in preview |
| The page has no Block Farm Editor property | The property alias is not exactly `blockfarmeditor_page_propertyeditor` |
| A block is not offered in the picker | Its definition is not enabled, or the area's `allowed-blocks` does not list its alias |
| A block renders nothing and shows no error | Its element type has no enabled definition |
| A view component is not used | The attribute's first argument does not match the element type alias |
| An area lost its content | Its `identifier` changed |
