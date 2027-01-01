import { mw, OO } from "../../globals";
import { uniqueArray, makeLink, joinWithAnd } from "../util";
// <nowiki>

function pageLinkNeedsColon(pageName) {
	const title = mw.Title.newFromText(pageName);
	return title && /^(File|Image|Category):.+/.test(title.getPrefixedText());
}

/**
 * @param {String} pageName
 * @returns {String} normalized page name, including the #fragment if there is one
 */
function normalizePageNameAndFragment(pageName) {
	const title = mw.Title.newFromText(pageName);
	const fragment = title.getFragment();
	return `${title.getPrefixedText()}${fragment ? "#" + fragment : ""}`;
}

/**
 * @param {String} pageName
 * @returns {String} wikilink
 */
function makeWikilink(pageName) {
	return `[[${pageLinkNeedsColon(pageName) ? ":" : ""}${normalizePageNameAndFragment(pageName)}]]`;
}

// {{Being merged from}} and {{Afd-merge from}} accept up to 20 pages
const maxMergeSources = 20;

class ResultItem {
	/**
	 * 
	 * @param {Object} config
	 *  @param {Object[]} config.availableResults relevant result objects from data.js
	 *  @param {String} [config.pageName] 
	 *  @param {String} [config.selectedResultName] 
	 *  @param {Boolean} [config.softResult] 
	 *  @param {Boolean} [config.selectivelyResult] 
	 *  @param {Boolean} [config.speedyResult] 
	 *  @param {Boolean} [config.deleteFirstResult] 
	 *  @param {String} [config.targetPageName] 
	 *  @param {String} [config.customResultText] 
	 *  @param {String} [config.nominatedPageName] name of the only nominated page. Omit if there are several, because then it isn't clear which one would be the target of a reverse merge.
	 *  @param {Boolean} [config.reverseResult]
	 *  @param {String[]} [config.mergeSourceInputs] what the user entered as the pages to merge from, for a reverse merge
	 * 
	 */
	constructor(config) {
		// call mixin constructor
		OO.EventEmitter.call(this);

		this.pageName = config.pageName;
		this.availableResults = config.availableResults,
		this.selectedResultName = config.selectedResultName || "";
		this.softResult = config.softResult || false;
		this.selectivelyResult = config.selectivelyResult || false;
		this.speedyResult = config.speedyResult || false;
		this.deleteFirstResult = config.deleteFirstResult || false;
		this.targetPageName = config.targetPageName || "";
		this.customResultText = config.customResultText || "";
		this.nominatedPageName = config.nominatedPageName || "";
		this.reverseResult = config.reverseResult || false;
		this.mergeSourceInputs = config.mergeSourceInputs || [""];
	}
	
	// Aliases
	get name() {
		return this.pageName;
	}
	get resultName() {
		return this.selectedResultName;
	}

	/**
	 * @param {Object|null} selectedResult data object for selected result, or null if none selected
	 */
	get selectedResult() {
		return this.availableResults.find(result => result.name === this.selectedResultName);
	}

	/**
	 * @param {Boolean} showSpeedyResult
	 */
	get showSpeedyResult() {
		return !!this.selectedResult && !!this.selectedResult.allowSpeedy;
	}

	/**
	 * @param {Boolean} showSoftResult
	 */
	get showSoftResult() {
		return !!this.selectedResult && !!this.selectedResult.allowSoft;
	}

	/**
	 * @param {Boolean} showDeleteFirstResult
	 */
	get showDeleteFirstResult() {
		return !!this.selectedResult && !!this.selectedResult.allowDeleteFirst;
	}

	/**
	 * @param {Boolean} showSelectivelyResult
	 */
	get showSelectivelyResult() {
		return !!this.selectedResult && !!this.selectedResult.allowSelectively;
	}

	/**
	 * @param {Boolean} showReverseResult
	 */
	get showReverseResult() {
		return !!this.selectedResult && !!this.selectedResult.allowReverse && !!this.nominatedPageName;
	}

	/**
	 * @param {Boolean} isReverseMerge other pages are merged into the nominated page
	 */
	get isReverseMerge() {
		return this.showReverseResult && this.reverseResult;
	}

	/**
	 * @param {Boolean} canAddMergeSource
	 */
	get canAddMergeSource() {
		return this.mergeSourceInputs.length < maxMergeSources;
	}

	/**
	 * @param {String[]} mergeSources pages to merge from, which may include #fragments. Empty if this isn't a reverse merge.
	 */
	get mergeSources() {
		if ( !this.isReverseMerge ) return [];
		return uniqueArray(
			this.mergeSourceInputs.filter(ResultItem.validatePageName).map(normalizePageNameAndFragment)
		);
	}

	/**
	 * @param {String[]} mergeSourcePageNames pages to merge from, without #fragments. Empty if this isn't a reverse merge.
	 */
	get mergeSourcePageNames() {
		return uniqueArray(
			this.mergeSources.map(mergeSource => mw.Title.newFromText(mergeSource).getPrefixedText())
		);
	}

	/**
	 * @param {Boolean} isMergedFromNominatedPage nominated page was entered as a page to merge from
	 */
	get isMergedFromNominatedPage() {
		return this.mergeSourcePageNames.includes(this.nominatedPageName);
	}

	/**
	 * @param {String} mergedFromNominatedPageError HTML
	 */
	get mergedFromNominatedPageError() {
		return `"${makeLink(this.nominatedPageName)}" is the nominated page, so it can't be merged from. In a reverse merge, other pages are merged <em>into</em> the nominated page. Enter a different page, or uncheck "Reverse merge" if you want to merge the nominated page into another page.`;
	}

	/**
	 * @param {Boolean} showResultOptions
	 */
	get showResultOptions() {
		return this.showSpeedyResult || this.showSoftResult || this.showDeleteFirstResult || this.showSelectivelyResult || this.showReverseResult;
	}

	/**
	 * @param {Boolean} showTarget
	 */
	get showTarget() {
		return !!this.selectedResult && !!this.selectedResult.requireTarget;
	}

	/**
	 * @param {String} resultTargetPageName target page of the result, which for a reverse merge is the nominated page
	 */
	get resultTargetPageName() {
		return this.isReverseMerge ? this.nominatedPageName : this.targetPageName;
	}

	/**
	 * @param {Boolean} targetIsValid
	 */
	get targetIsValid() {
		return ResultItem.validatePageName(this.resultTargetPageName);
	}

	/**
	 * @param {Boolean} showCustomResult
	 */
	get showCustomResult() {
		return !!this.selectedResult && this.selectedResult.name === "custom";
	}

	/**
	 * @param {Boolean} customResultIsValid
	 */
	get customResultIsValid() {
		return ResultItem.validateNonEmpty(this.customResultText);
	}

	/**
	 * @returns {String}
	 */
	getResultText() {
		if ( !this.selectedResult ) {
			return "";
		} else if ( this.selectedResult.name === "custom") {
			return this.customResultText.trim();
		}
		const prefix = (
			( this.isSpeedy() && "speedy " ) ||
			( this.isSoft() && "soft " ) ||
			( this.isDeleteFirst() && "delete and ")
		);
		const suffix = this.isSelectively() ? " selectively" : "";
		const reverse = this.isReverseMerge ? "reverse " : "";
		return ( prefix || "" ) + reverse + this.selectedResultName + suffix;
	}

	/**
	 * @returns {String} word to use between the result and its target, e.g. "redirect to", "merge into"
	 */
	get targetPreposition() {
		return this.selectedResultName === "merge" ? "into" : "to";
	}

	/**
	 * Target page formatted as a wikilink (default), or for "raw" format just
	 * the page name and fragment (transformed by mw.Title's text function).
	 * Text can be prepended, e.g. "to ". In all cases, returns an empty string
	 * if the target is invalid or not shown for the selected result.
	 * 
	 * @param {String} [format] "raw" or omitted
	 *  @param {Boolean} [format.raw] use "raw" format
	 *  @param {String} [format.prepend] text to prepend if target is valid/shown
	 * @returns {String} formatted target page
	 */
	getFormattedTarget(format) {
		if ( !this.targetIsValid || !this.showTarget ) return "";
		const prepend = format && format.prepend || "";
		const target = format && format.raw
			? normalizePageNameAndFragment(this.resultTargetPageName)
			: makeWikilink(this.resultTargetPageName);
		return prepend + target;
	}

	/**
	 * @param {Object} [options]
	 *  @param {Boolean} [options.shorten] only name the first page to merge from, and count the others
	 * @returns {String} text to add after the result of a reverse merge, e.g. " [[Foo]] and [[Bar]] into [[Nominated page]]", or an empty string if this isn't a reverse merge
	 */
	getReverseMergeText(options) {
		if ( !this.isReverseMerge ) return "";
		const target = this.getFormattedTarget({prepend: " into "});
		const links = this.mergeSources.map(makeWikilink);
		if ( !links.length ) return target;
		const preposition = this.isSoft() || this.isSelectively() ? "from " : "";
		const otherPagesCount = links.length - 1;
		const otherPages = `${otherPagesCount} other ${otherPagesCount === 1 ? "page" : "pages"}`;
		const sources = options && options.shorten && otherPagesCount
			? joinWithAnd([links[0], otherPages])
			: joinWithAnd(links);
		return ` ${preposition}${sources}${target}`;
	}

	/**
	 * Check if the target is a particular page, or a section of it
	 * @param {String} pageName
	 * @returns {Boolean}
	 */
	hasTargetPage(pageName) {
		if ( !this.targetIsValid || !this.showTarget ) return false;
		const targetTitle = mw.Title.newFromText(this.resultTargetPageName);
		return targetTitle.getPrefixedText() === mw.Title.newFromText(pageName).getPrefixedText();
	}

	/**
	 * Only the first page to merge from is required. Others are ignored if they are empty.
	 * @param {Number} index
	 * @returns {Boolean}
	 */
	isMergeSourceValid(index) {
		const input = this.mergeSourceInputs[index];
		if ( !input.trim() ) return index !== 0;
		const title = mw.Title.newFromText(input);
		return !!title && title.getPrefixedText() !== this.nominatedPageName;
	}

	/**
	 * @returns {Boolean}
	 */
	isValid() {
		return (
			!!this.selectedResult &&
			( !this.showTarget || this.targetIsValid ) &&
			( !this.isReverseMerge || this.mergeSourceInputs.every((_input, index) => this.isMergeSourceValid(index)) ) &&
			( !this.showCustomResult || this.customResultIsValid )
		);
	}

	/**
	 * @returns {Boolean}
	 */
	isSpeedy() {
		return this.showSpeedyResult && this.speedyResult;
	}
	
	/**
	 * @returns {Boolean}
	 */
	isSoft() {
		return this.showSoftResult && this.softResult;
	}

	/**
	 * @returns {Boolean}
	 */
	isDeleteFirst() {
		return this.showDeleteFirstResult && this.deleteFirstResult;
	}

	/**
	 * @returns {Boolean}
	 */
	isSelectively() {
		return this.showSelectivelyResult && this.selectivelyResult;
	}

	setPageName(pageName) {
		this.pageName = pageName;
		this.emit("update");
	}

	setSelectedResultName(name) {
		this.selectedResultName = name;
		this.emit("update");
	}

	setSoftResult(isSoft) {
		const wasSoftResult = this.softResult;
		this.softResult = !!isSoft;
		if ( this.softResult ) {
			this.speedyResult = false;
			this.deleteFirstResult = false;
		}
		this.emit("update");
		if ( this.isSoft() ) {
			this.emit("softSelect");
		} else if ( wasSoftResult ) {
			this.emit("softUnselect");
		}
	}

	setSpeedyResult(isSpeedy) {
		this.speedyResult = !!isSpeedy;
		if ( this.speedyResult ) {
			this.softResult = false;
			this.deleteFirstResult = false;
		}
		this.emit("update");
	}

	setDeleteFirstResult(isDeleteFirst) {
		this.deleteFirstResult = !!isDeleteFirst;
		if ( this.deleteFirstResult ) {
			this.softResult = false;
			this.speedyResult = false;
		}
		this.emit("update");
	}

	setSelectivelyResult(isSelectively) {
		this.selectivelyResult = !!isSelectively;
		this.emit("update");
	}

	setReverseResult(isReverse) {
		this.reverseResult = !!isReverse;
		this.emit("update");
	}

	setMergeSourceInput(index, input) {
		if ( this.mergeSourceInputs[index] === input ) { return false; }
		this.mergeSourceInputs = this.mergeSourceInputs.map((oldInput, i) => i === index ? input : oldInput);
		this.emit("update");
	}

	addMergeSourceInput() {
		if ( !this.canAddMergeSource ) { return false; }
		this.mergeSourceInputs = [...this.mergeSourceInputs, ""];
		this.emit("update");
	}

	removeMergeSourceInput(index) {
		this.mergeSourceInputs = this.mergeSourceInputs.filter((_input, i) => i !== index);
		this.emit("update");
	}

	setTargetPageName(target) {
		if ( this.targetPageName === target ) { return false; }
		this.targetPageName = target;
		this.emit("update");
	}

	setCustomResultText(text) {
		if ( this.customResultText === text ) { return false; }
		this.customResultText = text;
		this.emit("update");
	}

	static validatePageName(pageName) {
		return !!mw.Title.newFromText(pageName);
	}

	static validateNonEmpty(value) {
		return !!value.trim();
	}

	static newWithPageName(resultItem, pageName) {
		const newResultItem = new ResultItem(resultItem);
		newResultItem.setPageName(pageName);
		return newResultItem;
	}
}
OO.initClass( ResultItem );
OO.mixinClass( ResultItem, OO.EventEmitter );

export default ResultItem;
// </nowiki>
