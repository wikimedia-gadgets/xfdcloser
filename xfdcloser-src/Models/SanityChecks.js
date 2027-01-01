import { $, mw, OO } from "../../globals";
import { uniqueArray, makeLink } from "../util";
import API from "../api";
import { getRedirectReason } from "./RedirectList";
// <nowiki>

class SanityChecks {
	/**
	 * 
	 * @param {Object} config
	 *  @param {Discussion} config.discussion
	 *  @param {Result} config.result
	 *  @param {Options} config.options
	 */
	constructor(config) {
		// call mixin constructors
		OO.EventEmitter.call(this);

		this.discussion = config.discussion;
		this.result = config.result;
		this.options = config.options;

		this.showWarnings = true;
		this.showRedirections = true;

		this.result.connect(this, {update: "resetShowAll"});
		this.options.connect(this, {update: "resetShowAll"});
	}

	/**
	 * 
	 * @param {boolean} isOld 
	 * @param {boolean} isRelisted
	 * @returns {String[]} Warnings, or empty array if there are no warnings
	 */
	static date(isOld, isRelisted) {
		if ( !isOld && !isRelisted ) {
			return ["It has not yet been 7 days since the discussion was listed."];
		}
		return [];
	}

	/**
	 * 
	 * @param {string[]} actions 
	 * @param {number} numPages
	 * @returns {string[]} Warnings, or empty array if there are no warnings
	 */
	static massActions(actions, numPages) {
		if ( actions.some(action => action !== "noActions") && numPages > 3) {
			return [`Mass actions will be peformed (${numPages} nominated pages detected).`];
		}
		return [];
	}

	/**
	 * 
	 * @param {String[]} pageNames 
	 * @param {Number[]|null} expectedNamespaceNumbers
	 * @returns {String[]} Warnings, or empty array if there are no warnings
	 */
	static nominatedPagesNamespaces(pageNames, expectedNamespaceNumbers) {
		if ( !expectedNamespaceNumbers || !expectedNamespaceNumbers.length ) {
			return [];
		}
		const warnPages = pageNames
			.filter( pageName => !expectedNamespaceNumbers.includes(mw.Title.newFromText(pageName).getNamespaceId()) )
			.map( pageName => `<li>${makeLink(pageName)}</li>`);
		if ( !warnPages.length ) {
			return [];
		}
		return [`The following pages are not in the expected namespace:<ul>${warnPages.join("")}</ul>`];
	}

	/**
	 * 
	 * @param {String[]} targets 
	 * @param {Number[]|null} expectedNamespaceNumbers
	 * @returns {String[]} Warnings, or empty array if there are no warnings
	 */
	static targetsNamespaces(targets, expectedNamespaceNumbers) {
		if ( !expectedNamespaceNumbers || !expectedNamespaceNumbers.length ) {
			return [];
		}
		return uniqueArray(targets)
			.filter( target => !!target && !expectedNamespaceNumbers.includes(mw.Title.newFromText(target).getNamespaceId()) )
			.map( target => `Target page ${makeLink(target)} is not in the expected namespace.`);
	}

	/**
	 * Check for pages that are merged into themselves, when no other page is merged into them. Merging pages A and B into B is fine, but merging only B into B is not.
	 * @param {ResultItem[]} pageResults
	 * @param {String} venueType
	 * @returns {String[]} Warnings, or empty array if there are no warnings
	 */
	static mergesIntoSelf(pageResults, venueType) {
		// At other venues, such as TFD, the merge target is normally one of the nominated pages
		if ( !["afd", "mfd"].includes(venueType) ) {
			return [];
		}
		const merges = pageResults.filter(pageResult => pageResult.selectedResultName === "merge");
		return merges
			.filter( merge => {
				const mergesIntoThisPage = merges.filter(otherMerge => otherMerge.hasTargetPage(merge.pageName));
				return mergesIntoThisPage.length === 1 && mergesIntoThisPage[0] === merge;
			} )
			.map( merge => `${makeLink(merge.pageName)} will be merged into itself. Check that the merge target is correct.` );
	}

	/**
	 * @returns {String[]}
	 */
	getWarnings() {
		const actions = this.options.getOptions().map(optionItem => optionItem.selectedAction);
		const pageResults = this.result.getResultsByPage();
		const targets = pageResults.flatMap(pageResult => {
			return pageResult.showTarget && pageResult.targetPageName || [];
		});
		const expectedNamespaces = this.discussion.venue.ns_number;
		return [
			...SanityChecks.date(this.discussion.isOld, this.discussion.isRelisted),
			...SanityChecks.massActions(actions, this.discussion.pages.length),
			...SanityChecks.nominatedPagesNamespaces(this.discussion.pagesNames, expectedNamespaces),
			...SanityChecks.targetsNamespaces(targets, expectedNamespaces),
			...SanityChecks.mergesIntoSelf(pageResults, this.discussion.venue.type)
		];
	}

	/**
	 * @param {Object} options
	 *  @param {boolean} options.setExistences Set existence of pages (after resolving redirects), and their talk pages if applicable
	 * @returns {Promise<Object[]>} {from, to}[], with extra details for pages being merged at AFD (see RedirectList constructor)
	 */
	getRedirections(options) {
		if ( this.discussion.venue.expectRedirects ) {
			return $.Deferred().resolve([]);
		}
		return API.get({
			action: "query",
			titles: this.discussion.pagesNames,
			redirects: 1,
			prop: "info",
			inprop: "talkid",
			format: "json",
			formatversion: "2"
		}).then( response => {
			if ( options && options.setExistences )
				response.query.pages.forEach(page => {
					const title = mw.Title.newFromText(page.title);
					mw.Title.exist.set(title.getPrefixedDb(), !page.missing);
					if ( title.canHaveTalkPage() && !title.isTalkPage() ) {
						mw.Title.exist.set(title.getTalkPage().getPrefixedDb(), !!page.talkid);
					}
				});
			return response && response.query && response.query.redirects || [];
		}).then(redirections => this.addMergeSourceDetails(redirections));
	}

	/**
	 * For pages being merged at AFD, find out why they are redirects, because only moved pages should be resolved to their target.
	 * @param {Object[]} redirections {from, to}[]
	 * @returns {Object[]|Promise<Object[]>} redirections, see RedirectList constructor
	 */
	addMergeSourceDetails(redirections) {
		const mergeSourceNames = this.discussion.venue.type === "afd"
			? this.result.getResultsByPage()
				.filter(pageResult => pageResult.selectedResultName === "merge")
				.map(pageResult => pageResult.pageName)
			: [];
		const redirectedNames = redirections
			.map(redirection => redirection.from)
			.filter(pageName => mergeSourceNames.includes(pageName));
		if ( !redirectedNames.length ) {
			return redirections;
		}
		return this.getRedirectReasons(redirectedNames).then(reasons => {
			const movedNames = redirectedNames.filter(pageName => reasons[pageName] === "move");
			return this.getNamesWithRedirectedTalkPage(movedNames).then(namesWithRedirectedTalkPage =>
				redirections.map(redirection => reasons[redirection.from]
					? {
						...redirection,
						reason: reasons[redirection.from],
						isTalkPageRedirect: namesWithRedirectedTalkPage.includes(redirection.from)
					}
					: redirection
				)
			);
		});
	}

	/**
	 * @param {String[]} pageNames names of redirects
	 * @returns {Promise<Object<string,string>>} reason for each page name, see getRedirectReason
	 */
	getRedirectReasons(pageNames) {
		return API.get({
			action: "query",
			titles: pageNames,
			prop: "revisions",
			rvprop: "content",
			rvslots: "main",
			format: "json",
			formatversion: "2"
		}).then(response => {
			const reasons = {};
			response.query.pages.forEach(page => {
				reasons[page.title] = getRedirectReason(page.revisions && page.revisions[0].slots.main.content);
			});
			return reasons;
		});
	}

	/**
	 * @param {String[]} pageNames
	 * @returns {Promise<String[]>} names of the pages whose talk page is a redirect
	 */
	getNamesWithRedirectedTalkPage(pageNames) {
		if ( !pageNames.length ) {
			return $.Deferred().resolve([]);
		}
		return API.get({
			action: "query",
			titles: pageNames.map(pageName => mw.Title.newFromText(pageName).getTalkPage().getPrefixedText()),
			prop: "info",
			format: "json",
			formatversion: "2"
		}).then(response => {
			const redirectedTalkPages = response.query.pages.filter(page => page.redirect).map(page => page.title);
			return pageNames.filter(
				pageName => redirectedTalkPages.includes(mw.Title.newFromText(pageName).getTalkPage().getPrefixedText())
			);
		});
	}

	setShowWarnings(show) {
		this.showWarnings = !!show;
		this.emit("update");
	}

	setShowRedirections(show) {
		this.showRedirections = !!show;
		this.emit("update");
	}

	resetShowAll() {
		this.showWarnings = true;
		this.showRedirections = true;
		this.emit("update");
	}

}
OO.initClass( SanityChecks );
OO.mixinClass( SanityChecks, OO.EventEmitter );

export default SanityChecks;
// </nowiki>
