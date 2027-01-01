import { OO } from "../../globals";
// <nowiki>

export default class MergeSourcesWidgetController {
	constructor(model, widget) {
		this.model = model;
		this.model.connect(this, {update: "updateFromModel"});

		this.widget = widget;
		this.widget.firstSourceInput.connect(this, {change: ["onSourceChange", 0]});
		this.widget.addButton.connect(this, {click: "onAddClick"});
	}

	updateFromModel() {
		const [ firstInput, ...additionalInputs ] = this.model.mergeSourceInputs;
		this.widget.firstSourceInput
			.setValue(firstInput)
			.setValidityFlag(this.model.isMergeSourceValid(0));
		this.widget.nominatedPageInput.setValue(this.model.nominatedPageName);
		this.widget.addButton.setDisabled(!this.model.canAddMergeSource);

		while ( this.widget.additionalSources.length > additionalInputs.length ) {
			this.widget.removeLastSource();
		}
		while ( this.widget.additionalSources.length < additionalInputs.length ) {
			this.addSource();
		}
		this.widget.additionalSources.forEach(({ input }, index) => {
			input
				.setValue(additionalInputs[index])
				.setValidityFlag(this.model.isMergeSourceValid(index + 1));
		});

		this.widget.nominatedPageError
			.setLabel(new OO.ui.HtmlSnippet(this.model.mergedFromNominatedPageError))
			.toggle(this.model.isMergedFromNominatedPage);
	}

	addSource() {
		const { input, removeButton } = this.widget.addSource();
		const sourceIndex = this.widget.additionalSources.length;
		input.connect(this, {change: ["onSourceChange", sourceIndex]});
		removeButton.connect(this, {click: ["onRemoveClick", sourceIndex]});
	}

	onSourceChange(sourceIndex, value) {
		this.model.setMergeSourceInput(sourceIndex, value);
	}

	onAddClick() {
		this.model.addMergeSourceInput();
		const { additionalSources } = this.widget;
		additionalSources[additionalSources.length - 1].input.focus();
	}

	onRemoveClick(sourceIndex) {
		this.model.removeMergeSourceInput(sourceIndex);
	}
}
// </nowiki>
