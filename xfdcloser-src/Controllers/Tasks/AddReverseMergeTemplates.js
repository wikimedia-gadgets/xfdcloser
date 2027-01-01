import TaskItemController from "../TaskItemController";
import RemoveNomTemplates from "./RemoveNomTemplates";
import { rejection, dmyDateString, uniqueArray } from "../../util";
// <nowiki>

/**
 * @param {String[]} values
 * @returns {String} wikitext of unnamed template parameters, e.g. "Foo|Bar". They are numbered if one of them has an equals sign, which would otherwise be read as a parameter name.
 */
function makeUnnamedParameters(values) {
	const needNumbers = values.some(value => value.includes("="));
	return values.map((value, index) => needNumbers ? `${index + 1}=${value}` : value).join("|");
}

/**
 * AFD only: tag the pages of a reverse merge, where other pages (the sources) are merged into the nominated page.
 */
export default class AddReverseMergeTemplates extends TaskItemController {
	constructor(model, widgets) {
		super(model, widgets);
		this.model.setName("Adding merge templates");
	}

	get nominatedPageName() {
		return this.model.getResolvedPageNames()[0];
	}

	get nominatedTalkPageName() {
		return this.model.getResolvedTalkpagesNames()[0];
	}

	get sourcePageNames() {
		const [ pageResult ] = this.model.getPageResults("merge");
		return uniqueArray(this.model.discussion.redirects.resolve(pageResult.mergeSourcePageNames));
	}

	transformNominatedPage(page) {
		if ( this.model.aborted ) return rejection("aborted");

		const sources = makeUnnamedParameters(this.sourcePageNames);
		const beingMergedFrom = `{{Being merged from|${sources}|discussion=${this.model.discussion.discussionSubpageName}|date={{subst:CURRENTMONTHNAME}} {{subst:CURRENTYEAR}}}}\n`;
		return RemoveNomTemplates.transform(this, page, beingMergedFrom);
	}

	transformNominatedTalkPage(page) {
		if ( this.model.aborted ) return rejection("aborted");
		if ( page.title !== this.nominatedTalkPageName ) return rejection("unexpectedTitle");

		return {
			prependtext: this.model.venue.wikitext.mergeFrom
				.replace(/__NOMINATED__/, () => makeUnnamedParameters(this.sourcePageNames))
				.replace(/__DEBATE__/, () => this.model.discussion.discussionSubpageName)
				.replace(/__DATE__/, dmyDateString(new Date())),
			summary: this.model.getEditSummary()
		};
	}

	transformSourcePage(page) {
		if ( this.model.aborted ) return rejection("aborted");
		if ( !this.sourcePageNames.includes(page.title) ) return rejection("unexpectedTitle");
		if ( page.missing ) return rejection("doesNotExist");

		return {
			prependtext: this.model.venue.wikitext.mergeTo
				.replace(/__TARGET__/, () => makeUnnamedParameters([this.nominatedPageName]))
				.replace(/__DEBATE__/, () => this.model.discussion.discussionSubpageName)
				.replace(/__DATE__/, dmyDateString(new Date())),
			summary: this.model.getEditSummary(),
			nocreate: 1
		};
	}

	transform(page) {
		switch ( page.title ) {
		case this.nominatedPageName:
			return this.transformNominatedPage(page);
		case this.nominatedTalkPageName:
			return this.transformNominatedTalkPage(page);
		default:
			return this.transformSourcePage(page);
		}
	}

	doTask() {
		const pagesToEdit = [this.nominatedPageName, this.nominatedTalkPageName, ...this.sourcePageNames]
			.filter(pageName => !!pageName);
		this.model.setTotalSteps(pagesToEdit.length);
		this.model.setDoing();
		return this.api.editWithRetry(
			pagesToEdit,
			null,
			page => this.transform(page),
			() => this.model.trackStep(),
			(code, error, title) => this.handlePageError(code, error, title)
		).catch(
			(errortype, code, error) => this.handleOverallError(errortype, code, error)
		);
	}
}
// </nowiki>
