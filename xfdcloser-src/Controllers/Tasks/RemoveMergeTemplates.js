import TaskItemController from "../TaskItemController";
import { $, mw } from "../../../globals";
import stripMergeTemplates from "../../stripMergeTemplates";
import { rejection } from "../../util";
// <nowiki>

/**
 * AFD only (although this is checked in TaskList): Remove merge templates from target pages (for merge and redirect outcomes), and from pages that link to the nomination page (for all outcomes, except those with no automated actions).
 */
export default class RemoveMergeTemplates extends TaskItemController {
	constructor(model, widgets) {
		super(model, widgets);
		this.model.setName("Removing merge templates");
	}

	doTask() {
		const pageResults = this.model.getPageResults().filter(pageResult => {
			const action = this.getAction(pageResult);
			return action && action !== "noActions";
		});
		if ( !pageResults.length ) {
			this.skipTask();
			return $.Deferred().resolve().promise();
		}

		const targetPages = this.getSourcesByTargetPage(pageResults);
		const excludedPages = this.getPagesBeingDeletedOrRedirected();
		this.model.setDoing();

		return this.getBacklinkPages().then(backlinkPages => {
			const allSourcePages = pageResults.map(pageResult => this.getResolvedPageName(pageResult));
			// If a target page is also a backlink, the backlink's source pages are used, because they include the target's.
			const sourcesByPage = new Map([
				...targetPages,
				...backlinkPages.map(page => [page, allSourcePages])
			]);
			excludedPages.forEach(page => sourcesByPage.delete(page));
			return this.editPages(sourcesByPage);
		});
	}

	skipTask() {
		this.model.setTotalSteps(1);
		this.model.trackStep("skipped");
	}

	/**
	 * @returns {String|undefined} Name of the action selected for the page's outcome, such as "redirectAndUpdate" or "noActions"
	 */
	getAction(pageResult) {
		return this.model.options.getOptionValues(pageResult.selectedResultName)?.action;
	}

	getResolvedPageName(pageResult) {
		return this.model.discussion.redirects.resolveOne(pageResult.pageName);
	}

	normalizeTitle(pageName) {
		return mw.Title.newFromText(pageName).getPrefixedText();
	}

	/**
	 * Get the target pages of merge and redirect outcomes. There can be more than one.
	 * @returns {Map<String, String[]>} source pages to look for in merge templates, by target page. Every target page has the source pages of all targets.
	 */
	getSourcesByTargetPage(pageResults) {
		const mergesAndRedirects = pageResults.filter(pageResult => {
			const action = this.getAction(pageResult);
			return (pageResult.selectedResultName === "merge" && action === "mergeAndUpdate") ||
				(pageResult.selectedResultName === "redirect" && action === "redirectAndUpdate");
		});
		const sourcePages = mergesAndRedirects.map(pageResult => this.getResolvedPageName(pageResult));
		return new Map(mergesAndRedirects.map(pageResult => [
			this.normalizeTitle(pageResult.getFormattedTarget({raw: true})),
			sourcePages
		]));
	}

	/**
	 * Pages that are deleted or turned into redirects by this close. Editing them is pointless, and risks recreating a deleted page or overwriting a fresh redirect. Redirect targets are not included.
	 * @returns {String[]} normalized page titles
	 */
	getPagesBeingDeletedOrRedirected() {
		return this.model.result.getResultsByPage()
			.filter(pageResult => ["deletePages", "redirectAndUpdate"].includes(this.getAction(pageResult)))
			.flatMap(pageResult => [pageResult.pageName, this.getResolvedPageName(pageResult)])
			.map(pageName => this.normalizeTitle(pageName));
	}

	/**
	 * @returns {Promise<String[]>} normalized titles of all articles and drafts that link to the nomination page
	 */
	getBacklinkPages() {
		return this.api.queryWithContinue({
			list: "backlinks",
			bltitle: this.model.discussion.discussionPageName,
			// Mainspace and draftspace
			blnamespace: "0|118",
			bllimit: "max"
		}).then(
			result => result.backlinks.map(page => this.normalizeTitle(page.title)),
			(code, error) => {
				this.model.addError(`${code || "unknown"} error: Could not read backlinks to the discussion`);
				this.logError(code, error);
				return rejection(code, error);
			}
		);
	}

	/**
	 * Edit pages one at a time.
	 * @param {Map<String, String[]>} sourcesByPage source pages to look for in merge templates, by page to edit
	 */
	editPages(sourcesByPage) {
		if ( this.model.aborted ) return rejection("aborted");
		if ( !sourcesByPage.size ) {
			this.skipTask();
			return;
		}
		this.model.setTotalSteps(sourcesByPage.size);
		let edits = $.Deferred().resolve().promise();
		sourcesByPage.forEach((sourcePages, pageName) => {
			edits = edits.then(() => this.editPage(pageName, sourcePages));
		});
		return edits;
	}

	/**
	 * Don't batch these edits, even though it would be faster. Each page's wikitext must be fetched just before it's edited. Batching caused this task to undo XFDcloser edits from previous steps, such as recreating deleted pages and undoing freshly placed redirects.
	 */
	editPage(pageName, sourcePages) {
		if ( this.model.aborted ) return rejection("aborted");
		return this.api.editWithRetry(
			pageName,
			{rvprop: "ids|content|timestamp"},
			page => this.transform(page, sourcePages),
			() => this.model.trackStep(),
			(code, error, title) => this.handlePageError(code, error, title)
		).catch((errortype, code, error) => this.handleOverallError(errortype, code, error));
	}

	/**
	 * @param {Object} page simplified API page object
	 * @param {String[]} sourcePages
	 * @returns {Object|Promise} edit parameters, or promise rejected with an error code
	 */
	transform(page, sourcePages) {
		if ( this.model.aborted ) return rejection("aborted");
		if ( page.missing ) return rejection("skippedMissingPage");
		const baseRevisionId = page.revisions?.[0]?.revid;
		if ( !Number.isSafeInteger(baseRevisionId) || baseRevisionId <= 0 ) return rejection("missingBaseRevision");
		if ( typeof page.content !== "string" ) return rejection("missingBaseContent");

		const text = sourcePages.reduce(
			(wikicode, sourcePage) => stripMergeTemplates(wikicode, sourcePage, this.model.discussion.discussionPageName),
			page.content
		);
		if ( text === page.content ) return rejection("skippedNoneFound");
		return {
			text,
			summary: this.model.getEditSummary({prefix: "Removing merge template(s) because"}),
			baserevid: baseRevisionId,
			nocreate: 1
		};
	}

	handlePageError(code, error, title) {
		const isNothingToDo = ["skippedNoneFound", "skippedMissingPage", "missingtitle"].includes(code);
		if ( isNothingToDo ) {
			this.model.trackStep("skipped");
			return;
		}
		super.handlePageError(code, error, title);
	}
}
// </nowiki>
