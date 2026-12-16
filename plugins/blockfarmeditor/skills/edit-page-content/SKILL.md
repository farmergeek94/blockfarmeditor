---
name: edit-page-content
description: Read or change the blocks on an Umbraco page that uses Block Farm Editor without the visual editor - understand the block tree held in the blockfarmeditor_page_propertyeditor property, add, update, move or remove blocks, and save the page through the Umbraco CMS Developer MCP tools or the Management API. Use when asked to inspect, create or edit the content, blocks or layout of a Block Farm Editor page.
---

# Edit the blocks on a Block Farm Editor page

A Block Farm Editor page keeps all of its blocks in one document property. Its alias is always `blockfarmeditor_page_propertyeditor`, and its value is a tree. To change a page you read that tree, change it, and write the whole tree back.

## The block tree

```json
{
  "identifier": "BlockFarmEditor",
  "blocks": [
    {
      "unique": "5280d691-7534-5910-a0fc-267be0522621",
      "blocks": [
        {
          "unique": "34458334-a906-4bae-bfe7-24fd2bb67bc0",
          "contentTypeKey": "7b8e452e-2a72-411b-97f7-a7fed2fe80cd",
          "properties": { "title": "Welcome" },
          "blocks": []
        }
      ]
    }
  ]
}
```

The tree alternates between two kinds of node:

| Node | Has | Its `blocks` holds |
|---|---|---|
| Page root | `blocks`, plus members such as `identifier` | block areas |
| Block area | `unique`, `blocks` | blocks, in display order |
| Block | `unique`, `contentTypeKey`, `properties`, `blocks` | the block areas inside this block |

In the example, the root holds one area (the `main` area of the template), and that area holds one block.

- **Block area.** One per `<block-area identifier="...">` tag in the Razor view that renders its parent. Its `unique` is derived from the identifier (see below). It has no `contentTypeKey` and no `properties`.
- **Block.** `contentTypeKey` is the key of the block's element type. `properties` is keyed by the element type's property aliases. `unique` is a new random GUID for each block.
- A block that is not a container has `"blocks": []`.
- A block never sits directly inside another block, and an area never sits directly inside another area.

## Block area uniques

A block area is found by its `unique`, which is a version 5 UUID of the tag's `identifier` in the namespace `64d51b94-10c1-4225-9329-b2a54d0e47ce`. The identifier is case sensitive. The same identifier gives the same unique wherever it is used.

Compute it with the bundled script (Node 18 or later, no dependencies):

```bash
node scripts/block-area-unique.mjs main container
# main        5280d691-7534-5910-a0fc-267be0522621
# container   0bf4083f-2e94-5281-a2d1-45d75f1bdb22
```

The identifiers exist only in the site's Razor views, so read them there:

- **Page areas**: the template of the page's document type, and its layout.
- **Areas inside a block**: the block's partial view or view component view. Find the view path in the block's definition (`get-block-definitions` returns it).
- **Computed identifiers**: some views build the identifier from data, for example `identifier="column-@(item.Key.ToString("N").Substring(0, 8))"`. Work out the resulting string first. A column whose key is `68ec88a5-9f15-...` gives `column-68ec88a5`.

If an area you need is not in the tree yet, add `{ "unique": "<derived unique>", "blocks": [] }` to its parent's `blocks`. An area that is missing from the tree renders nothing.

## Two formats of the same tree

| Where you see it | Tree is | Each block property value is |
|---|---|---|
| Management API and MCP tools | a JSON object | the editor value of that property's data type |
| Database and uSync content files | a JSON string | the stored value, where complex values are themselves JSON strings |

Work through the Management API or the MCP tools. On save, Block Farm Editor runs every block property through its own property editor to turn editor values into stored values, and on read it turns them back.

**Always send the tree as a JSON object, never as a string.** A string is saved exactly as sent, without converting the property values, and the page can then fail to render.

Do not hand-edit the stored JSON in a uSync content file unless you know the stored format of every property you touch.

## Property values

A block property takes the same value the Management API takes for a document property of the same data type. A text box is a string. For anything else, copy the shape from:

1. an existing block of the same type on any page, or
2. a document property that uses the same data type.

Use the element type to learn a block's properties: its property aliases, and the data type of each.

## Workflow with the Umbraco CMS Developer MCP

These tool names are from `@umbraco-cms/mcp-dev` 19. Check the tool list if a name is missing.

1. **Read the page** with `get-document-by-id`. Find the entry in `values` whose `alias` is `blockfarmeditor_page_propertyeditor`. Note its `culture`: the property can vary by culture, in which case there is one tree per culture.
2. **Learn the block types.** `get-block-definitions`, from this plugin's `blockfarmeditor` MCP server, lists the blocks the site offers: each enabled definition with its element type's alias and `contentTypeKey`, its category, and its view path. Then use `get-document-type-by-id` for a block's properties, and the data type tools for each property's data type. Without that server, find the element types with `get-all-document-types`, and check that each has an enabled definition.
3. **Learn the areas.** Read the Razor views as described above.
4. **Change the tree.** Keep every member you did not mean to change, including members you do not recognise and every existing `unique`.
5. **Save** with `update-document-properties`, sending the whole tree as the value:
   ```
   {
     "id": "<document id>",
     "properties": [
       { "alias": "blockfarmeditor_page_propertyeditor", "value": <the whole changed tree, as an object> }
     ]
   }
   ```
   The value replaces the property, so anything left out of the tree is removed from the page.
   Add `"culture": "<iso code>"` when the property varies by culture.
6. **Read the page again** and check that the tree is what you intended.
7. **Publish** with `publish-document` only when asked to. Saving changes the draft; the live site shows the last published version.

Do not use `update-block-property` for this property. It only understands Block List, Block Grid and rich text blocks.

Without the MCP server, the same read and write go through the Management API document endpoints, with the same object shape for the property value.

## The block definitions tool

This plugin has its own MCP server, `blockfarmeditor`. Its `get-block-definitions` tool takes an optional `category` and an optional `alias`, and returns the site's enabled block definitions:

```json
{
  "count": 1,
  "definitions": [
    {
      "key": "02077539-6e15-41fc-a562-4d08f0228876",
      "alias": "card",
      "name": "Card",
      "description": "Card display",
      "icon": "icon-credit-card",
      "contentTypeKey": "44c57e74-f4f5-432e-a6e5-d9f27f06b43c",
      "category": "Blocks",
      "type": "partial",
      "viewPath": "~/Views/Partials/BlockFarmEditor/Blocks/Card.cshtml",
      "viewComponent": null
    }
  ]
}
```

`contentTypeKey` is what a block node carries. `viewPath` is the view to read for the block's own areas. `viewComponent` is the class name when the block renders through a view component.

The server signs in as an Umbraco API user, with the same three settings as the Umbraco CMS Developer MCP server. Set them in the environment Claude Code starts in:

| Variable | Value |
|---|---|
| `UMBRACO_BASE_URL` | Root of the site, for example `https://localhost:44391` |
| `UMBRACO_CLIENT_ID` | Client id of the API user |
| `UMBRACO_CLIENT_SECRET` | Client secret of the API user |

For a site with a self-signed certificate, also set `NODE_EXTRA_CA_CERTS` to the certificate file. The API user needs backoffice access, and the site needs a version of `BlockFarmEditor.Umbraco` that has the endpoint the tool reads, `GET /umbraco/blockfarmeditor/definitions/list`. The tool says which of these is wrong when it fails.

The server also has `create-block-definition`, `update-block-definition` and `delete-block-definition`. They change which blocks the site offers, not the content of a page: see the build-blocks skill.

The same endpoint can be called directly with the API user's bearer token; it returns the list as `{ "data": [...] }`.

## Changing the tree

- **Add a block.** Insert a block node into the `blocks` of the target area at the position it should appear. Give it a new random GUID as `unique`, the element type's key as `contentTypeKey`, its `properties`, and `"blocks": []`.
- **Add a container block.** As above, then add one area node to its `blocks` for each area its view renders that you want to fill.
- **Update a block.** Change values in its `properties`. Leave `unique` and `contentTypeKey` alone.
- **Move a block.** Remove the node from one area's `blocks` and insert it, unchanged, into another's.
- **Remove a block.** Delete its node. Everything nested inside it goes with it.
- **Copy a block.** Duplicate the node and give the copy and every block inside it a new `unique`. Area uniques stay the same.

## What is and is not checked

Nothing validates the shape of the tree when it is saved, so these fail silently:

| Mistake | Result |
|---|---|
| `contentTypeKey` is not an element type with an enabled block definition | the block renders nothing |
| Area `unique` does not match an identifier in the view | the area's blocks are not rendered |
| Property alias is not on the element type | the value is dropped on save |
| Property value makes its property editor fail | the value is dropped on save |
| Tree sent as a string | saved unconverted |

An area can limit which blocks it accepts with `allowed-blocks="..."` on its tag, listing element type aliases. Only the visual editor enforces this. Read the view and respect the list yourself.

## Checking the result

- Unpublished changes only show in the backoffice preview of the page. In preview, a block that fails to render shows its error; on the live site the error is hidden.
- If a block is missing from the output with no error, check its `contentTypeKey`, that its definition is enabled, and the `unique` of the area it is in.
