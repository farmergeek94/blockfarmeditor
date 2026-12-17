# Changelog

All notable changes to this project are documented in this file.

## 19.0.0
- Upgraded to Umbraco 19 and .NET 11.
- Updated frontend dependencies (lit 3.3.3, vite 8.4.3, @umbraco-cms/backoffice 19.0.0).
- Published blocks are now built by Umbraco's block element service, as Umbraco 19 removed the PublishedElement class.
- Breaking: IBlockPropertyValueMapper.ToBlockDefinition and ToPageDefinition now take the owning content and a preview flag.
- Added an API endpoint to list the enabled block definitions.
- Added an API endpoint to delete a block definition. Requires Settings access, and leaves the element type in place.

## 17.7.0
- Upgraded to Umbraco 17.7.0 and uSync 17.4.2.
- Refactored block data and property value handling.
- Improved block render error handling - details only shown in preview.

## 17.2.12
- Refactor block definitions retrieval to use BlockDefinitions type and flatten data structure

## 17.2.11
- Resolved a bug where the block type names were not coming through.  

## 17.2.10
- Updated to lock down the edit mode to only work in preview mode.

## 17.2.9
- correcting validation for the categories.
- Resolved bug importing into sql db.

## 17.2.8
- Updated the export and import to include compositions as well as bugfix for no group property types.

## 17.2.7
- Comprehensive Import/Export for Block Definitions.
- Restricted definition updates permissions to require Settings Access.

## 17.2.6
- Removed stream reset.

## 17.2.5
- Added support for published content and culture in block viewcomponents.

## 17.2.4
- Assembly loading improvements and ViewComponent bugfix.

## 17.2.3
- Resolved an issue when there are no property groups.

## 17.2.2
- Added the Definition Actions back in.

## 17.2.1
- Resolve client library static assets.

## 17.2.0
- Updated Umbraco to 17.2.0.

## 17.1.15
- Licensed under MIT.

## 17.1.14
- Styling updates and improvements.

## 17.1.13
- Resolved a boolean parse issue.

## 17.1.12
- Resolved Composition PropertyTypes not being resolved.

## 17.1.11
- Added in orphaned PropertyGroups.

## 17.1.10
- Resolved composition propertygroups.

## 17.1.9
- Resolved core nuget upgrade.

## 17.1.8
- Additional membership changes.

## 17.1.7
- Resolved an issue for logged in members.

## 17.1.6
- Resolved a position issue.

## 17.1.5
- Locking down some more styles.

## 17.1.4
- Changed some styling.

## 17.1.3
- Resolved an issue with saving block definitions.

## 17.1.2
- Bug fixes related to layout saving.
- Minor enhancements to layout handling.

## 17.1.0
- Added support for saving layouts.

## 17.0.1
- Converted layout handling to use `IEntity`.

## 17.0.0
- Updated for compatibility with Umbraco 17.

## 2.0.0
- Switched to using Element Document Types for blocks.

## 1.2.0
- Switched to using data types instead of property editors directly.
- Added `allowed-blocks` support to the tag helper.

## 1.1.2
- Resolved an issue with the block list.

## 1.1.1
- Fixed a movement issue with sibling areas.

## 1.1.0
- Added the "show layers" feature.
- Stabilized block movement behavior.

## 1.0.4
- Fully integrated Umbraco value editors and converters.

## 1.0.3
- Added parent block editing functionality.

## 1.0.2
- Implemented the `AddBlockFarmEditor` method.
- Removed the Composer (to be reintroduced in a separate project).

## 1.0.0
- Initial release for testing.