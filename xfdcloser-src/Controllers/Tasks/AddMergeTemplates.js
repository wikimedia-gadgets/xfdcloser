import { $, mw } from "../../../globals";
import TaskItemController from "../TaskItemController";
import RemoveNomTemplates from "./RemoveNomTemplates";
import { rejection, dmyDateString, uniqueArray, makeLink } from "../../util";
// <nowiki>

/**
 * @private
 * @prop {String[]} config.from Names of pages to merge from
 * @prop {String} config.to Name pf page to merge to
 * @prop {String} mergeToTemplate Wikitext of template to place on the "from" pages
 * @prop {String[]} mergeFromTemplates Wikitext of templates to place on the "to" page's talk page
 * @prop {Boolean} config.isNominatedPage merge target is one of the pages nominated in the discussion
 */
class Merger {
	/**
	 * @param {Object} config
	 *  @param {String[]} config.from Names of pages to merge from
	 *  @param {String} config.to Name of page to merge to
	 *  @param {String} config.mergeToTemplate Wikitext of template to place on the "from" pages
	 *  @param {String[]} config.mergeFromTemplates Wikitext of templates to place on the "to" page's talk page
	 *  @param {Boolean} config.isNominatedPage merge target is one of the pages nominated in the discussion
	 */
	constructor(config) {
		this.from = config.from;
		this.target = config.target;
		this.mergeToTemplate = config.mergeToTemplate;
		this.mergeFromTemplates = config.mergeFromTemplates;
		this.isNominatedPage = config.isNominatedPage;
	}
	get mergeFromWikitext() {
		return this.mergeFromTemplates.join("");
	}
}

export default class AddMergeTemplatesTask extends TaskItemController {
	constructor(model, widgets) {
		super(model, widgets);
		this.model.setName("Adding merge templates");
	}

	/**
	 * @param {ResultItem} pageResult
	 * @returns {Boolean} page is merged into itself
	 */
	isMergeIntoSelf(pageResult) {
		const resolvedPageName = this.model.discussion.redirects.resolveOne(pageResult.pageName);
		return pageResult.hasTargetPage(pageResult.pageName) || pageResult.hasTargetPage(resolvedPageName);
	}

	/**
	 * @param {ResultItem} pageResult
	 * @returns {Boolean} page is merged into itself, and another page is also merged into it
	 */
	isRedundantMergeIntoSelf(pageResult) {
		return this.isMergeIntoSelf(pageResult) && this.model.getPageResults().some(
			otherResult => otherResult.hasTargetPage(pageResult.targetPageName) && !this.isMergeIntoSelf(otherResult)
		);
	}

	/**
	 * @param {String} [resultType]
	 * @returns {ResultItem[]} page results that need merge templates
	 */
	getPageResultsToTag(resultType) {
		return this.model.getPageResults(resultType).filter(pageResult => !this.isRedundantMergeIntoSelf(pageResult));
	}

	/**
	 * @param {ResultItem} pageResult
	 * @returns {Boolean} nominated page is a redirect tagged with {{R from merge}}
	 */
	isAlreadyMerged(pageResult) {
		const { redirects } = this.model.discussion;
		const redirection = redirects.getMergeSource(redirects.resolveOne(pageResult.pageName));
		return !!redirection && redirection.reason === "merge";
	}

	/**
	 * @returns {ResultItem[]} page results that need {{Being merged from}} on their target. Pages that have already been merged don't need it.
	 */
	getPageResultsBeingMerged() {
		return this.getPageResultsToTag("merge").filter(pageResult => !this.isAlreadyMerged(pageResult));
	}

	/**
	 * @returns {Merger[]} mergers, excluding redundant merges of pages into themselves
	 */
	getMergers() {
		const pageResults = this.getPageResultsToTag();
		const targets = uniqueArray(
			pageResults.map(pageResult => pageResult.getFormattedTarget({raw: true}))
		);
		const curdate = dmyDateString(new Date());
		return targets.map(target => {
			const mergeFromPages = pageResults
				.filter(pageResult => pageResult.getFormattedTarget({raw: true}) === target )
				.map(pageResult => this.model.discussion.redirects.resolveOne(pageResult.pageName)
				);
			// Replacements are functions so that "$" is inserted as is. In a replacement string, "$$", "$&", "$`" and "$'" are special codes.
			const mergeToTemplate = this.model.venue.wikitext.mergeTo
				.replace(/__TARGET__/, () => target)
				.replace(/__DEBATE__/, () => this.model.discussion.discussionSubpageName)
				.replace(/__DATE__/, curdate)		
				.replace(/__TARGETTALK__/, () => mw.Title.newFromText(target).getTalkPage().getPrefixedText());
			const mergeFromTemplates = mergeFromPages
				.map( pageName => this.model.venue.wikitext.mergeFrom
					.replace(/__NOMINATED__/, () => pageName)
					.replace(/__DEBATE__/, () => this.model.discussion.discussionSubpageName)
					.replace(/__DATE__/, curdate)
				);
			const isNominatedPage = this.model.discussion.pagesNames.includes(this.model.discussion.redirects.unresolveOne(target));
			return new Merger({
				from: mergeFromPages,
				target,
				mergeToTemplate,
				mergeFromTemplates,
				isNominatedPage
			});
		});
	}

	transformTargetTalk(page) {
		if ( this.model.aborted ) return rejection("aborted");

		const merger = this.getMergers().find(
			merger => mw.Title.newFromText(merger.target).getTalkPage().getPrefixedText() === page.title
		);
		if ( !merger ) {
			return rejection("unexpectedTarget");
		}
		return {
			prependtext: merger.mergeFromWikitext,
			summary: this.model.getEditSummary()
		};
	}

	/**
	 * Add {{Being merged from}} template to the target article(s) of merge outcomes at AFD.
	 */
	transformTargetPage(page) {
		if ( this.model.aborted ) return rejection("aborted");
		if ( this.model.venue.type !== "afd" ) return rejection("unexpectedVenue");

		const targetPageResults = this.getPageResultsBeingMerged().filter(
			pageResult => pageResult.hasTargetPage(page.title)
		);
		if ( !targetPageResults.length ) {
			return rejection("unexpectedTarget");
		}

		const mergeFromPages = targetPageResults
			.map(pageResult => this.model.discussion.redirects.resolveOne(pageResult.pageName));
		if ( !mergeFromPages.length ) {
			return rejection("notMerge");
		}

		const beingMergedFromTemplates = mergeFromPages.map(pageName =>
			`{{Being merged from|${pageName}|discussion=${this.model.discussion.discussionSubpageName}|date={{subst:CURRENTMONTHNAME}} {{subst:CURRENTYEAR}}}}\n`
		).join("");
		return {
			prependtext: beingMergedFromTemplates,
			summary: this.model.getEditSummary()
		};
	}

	transformNominatedPage(page) {
		if ( this.model.aborted ) return rejection("aborted");

		const merger = this.getMergers().find(merger => merger.from.includes(page.title));
		const isRedundantMerge = this.model.getPageResults().some(
			pageResult => pageResult.hasTargetPage(page.title) && this.isRedundantMergeIntoSelf(pageResult)
		);
		if ( !merger && isRedundantMerge ) {
			return RemoveNomTemplates.transform(this, page);
		}
		if ( !merger ) {
			return rejection("unexpectedTitle");
		}
		const redirection = this.model.discussion.redirects.getMergeSource(page.title);
		if ( redirection && redirection.reason === "merge" ) {
			return rejection("redirectFromMerge");
		}
		return RemoveNomTemplates.transform(this, page, merger.mergeToTemplate);
	}

	/**
	 * A nominated page can also be a merge target, which is edited at the same time. Setting baserevid makes MediaWiki report a conflict between those edits, instead of letting this one overwrite the {{Being merged from}} template.
	 */
	transformNominatedPageRevision(page) {
		return $.when(this.transformNominatedPage(page)).then(
			editParams => ({...editParams, baserevid: page.revisions[0].revid})
		);
	}

	/**
	 * @param {String} pageName name of the page that was edited
	 */
	warnIfNominatedPageWasRedirect(pageName) {
		const redirection = this.model.discussion.redirects.getMergeSource(pageName);
		const hasMergeToTemplate = this.getMergers().some(merger => merger.from.includes(pageName));
		if ( !redirection || !hasMergeToTemplate ) return;
		if ( redirection.reason === "move" ) {
			this.model.addWarning(`Nominated page ${makeLink(redirection.from)} is currently a redirect tagged with {{${makeLink("Template:R from move", "R from move")}}}, so the article has likely been renamed during the discussion. The template has been placed at the new title.`);
		} else {
			this.model.addWarning(`Nominated article ${makeLink(redirection.from)} has been tagged, but it is currently a redirect.`);
		}
	}

	doTask() {
		const mergers = this.getMergers();
		if ( this.model.getPageResults().length === 0 ) {
			this.model.addWarning("None found");
			return rejection();
		}
		// Filter out targets which are also nominated pages
		const mergersToNotNominatedPages = mergers.filter(merger => !merger.isNominatedPage);
		const afdMergePageResults = this.model.venue.type === "afd"
			? this.getPageResultsBeingMerged()
			: [];
		const beingMergedFromTargets = uniqueArray(
			afdMergePageResults.map(pageResult =>
				mw.Title.newFromText(pageResult.getFormattedTarget({raw: true})).getPrefixedText()
			)
		);

		this.model.setTotalSteps(
			this.model.pageNames.length + mergersToNotNominatedPages.length + beingMergedFromTargets.length
		);
		this.model.setDoing();

		const editTargetsPages = beingMergedFromTargets.length && this.api.editWithRetry(
			beingMergedFromTargets,
			null,
			page => this.transformTargetPage(page),
			() => this.model.trackStep(),
			(code, error, title) => this.handlePageError(code, error, title)
		).catch( (errortype, code, error) => {
			if ( errortype === "read" ) {
				this.model.addError(code, error,
					`Could not read contents of merge target ${beingMergedFromTargets.length > 1 ? "pages" : "page"}`
				);
			}
			// Other errors already handled above
		} );

		// Edit the talk pages of the merge targets which are not nominated pages
		const editTargetsTalkPages = mergersToNotNominatedPages.length && this.api.editWithRetry(
			mergersToNotNominatedPages.map(
				merger => mw.Title.newFromText(merger.target).getTalkPage().getPrefixedText()
			),
			null,
			page => this.transformTargetTalk(page),
			() => this.model.trackStep(),
			(code, error, title) => this.handlePageError(code, error, title)
		).catch( (errortype, code, error) => {
			if ( errortype === "read" ) {
				this.model.addError(code, error, 
					`Could not read contents of target talk ${mergersToNotNominatedPages.length > 1 ? "pages" : "page"}`
				);
			}
			// Other errors already handled above
		} );

		const editNominatedPages = this.api.editWithRetry(
			this.model.getResolvedPageNames(),
			{rvprop: "ids|content|timestamp"},
			page => this.transformNominatedPageRevision(page),
			data => {
				this.model.trackStep();
				this.warnIfNominatedPageWasRedirect(data.edit.title);
			},
			(code, error, title) => this.handlePageError(code, error, title)
		).catch( (errortype, code, error) => {
			if ( errortype === "read" ) {
				this.model.addError(code, error, 
					`Could not read contents of nominated ${this.model.pageNames.length > 1 ? "pages" : "page"}`
				);
			}
			// Other errors already handled above
		} );

		return $.when(editTargetsPages, editTargetsTalkPages, editNominatedPages);
	}
}
// </nowiki>
