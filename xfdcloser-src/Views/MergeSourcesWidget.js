import { mw, OO } from "../../globals";
import MergeSourcesWidgetController from "../Controllers/MergeSourcesWidgetController";
// <nowiki>

/**
 * @param {String} value
 * @returns {Boolean} value is empty or a valid page name
 */
function validateOptionalPageName(value) {
	return !value.trim() || mw.Title.newFromText(value) !== null;
}

/**
 * Fields for the pages of a reverse merge: the pages to merge from, and the nominated page that they are merged into.
 *
 * @param {ResultItem} model
 */
function MergeSourcesWidget(model) {
	// Call parent constructor
	MergeSourcesWidget.super.call(this);

	this.model = model;

	this.addButton = new OO.ui.ButtonWidget( {
		label: "+ from",
		title: "Add another page to merge from"
	} );
	this.firstSourceInput = new OO.ui.TextInputWidget( {
		label: "from:",
		labelPosition: "before",
		classes: ["padLeft3em"],
		validate: validateOptionalPageName
	} );
	this.nominatedPageInput = new OO.ui.TextInputWidget( {
		label: "into:",
		labelPosition: "before",
		classes: ["padLeft3em"],
		disabled: true,
		title: "In a reverse merge, other pages are merged into the nominated page"
	} );
	// Additional pages to merge from. Each item has an `input`, a `removeButton` and a `layout`.
	this.additionalSources = [];
	this.nominatedPageError = new OO.ui.MessageWidget( {
		type: "error",
		inline: true
	} );

	this.$element.append(
		new OO.ui.ActionFieldLayout( this.firstSourceInput, this.addButton ).$element,
		this.nominatedPageInput.$element
	);
	this.additionalSourcesLayout = new OO.ui.FieldsetLayout();
	this.$element.append(
		this.additionalSourcesLayout.$element,
		this.nominatedPageError.$element
	);
	this.$element.children().css({"margin-top": "4px"});

	this.controller = new MergeSourcesWidgetController(this.model, this);
	this.controller.updateFromModel();
}
OO.inheritClass( MergeSourcesWidget, OO.ui.Widget );

/**
 * @returns {Object} the added item of `additionalSources`
 */
MergeSourcesWidget.prototype.addSource = function() {
	const input = new OO.ui.TextInputWidget( {
		label: "and from:",
		labelPosition: "before",
		classes: ["padLeft5em"],
		validate: validateOptionalPageName
	} );
	const removeButton = new OO.ui.ButtonWidget( {
		label: "Remove"
	} );
	const layout = new OO.ui.ActionFieldLayout( input, removeButton );
	layout.$element.css({"margin-top": "4px"});
	const source = { input, removeButton, layout };
	this.additionalSources.push(source);
	this.additionalSourcesLayout.addItems([layout]);
	return source;
};

MergeSourcesWidget.prototype.removeLastSource = function() {
	const { layout } = this.additionalSources.pop();
	this.additionalSourcesLayout.removeItems([layout]);
};

export default MergeSourcesWidget;
// </nowiki>
