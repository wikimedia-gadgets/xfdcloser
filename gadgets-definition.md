# Gadgets definition
This file contains the gadget definitions to use on the `MediaWiki:Gadgets-definition` page.

## Version 3 only
These are lines used for XFDcloser version 3 (from before this repository was set up).
```
* XFDcloser[ResourceLoader|rights=extendedconfirmed|type=general]|XFDcloser.js
* XFDcloser-core[ResourceLoader|dependencies=mediawiki.util,mediawiki.api,mediawiki.Title,oojs-ui-core,oojs-ui-widgets,oojs-ui-windows,jquery.ui,ext.gadget.libExtraUtil,ext.gadget.morebits|hidden|type=general]|XFDcloser-core.js|XFDcloser.css
```

## Version 4
These are the lines to use for XFDcloser version 4.
```
* XFDcloser[ResourceLoader|dependencies=mediawiki.user|rights=extendedconfirmed|type=general]|XFDcloser.js
* XFDcloser-core[ResourceLoader|dependencies=mediawiki.util,mediawiki.api,mediawiki.Title,oojs-ui-core,oojs-ui-widgets,oojs-ui-windows,oojs-ui.styles.icons-interactions,oojs-ui.styles.icons-content,oojs-ui.styles.icons-moderation,oojs-ui.styles.icons-alerts|hidden|type=general]|XFDcloser-core.js|XFDcloser-core.css
```