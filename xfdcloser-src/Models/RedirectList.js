import { mw } from "../../globals";
import Template from "../Template";
import { redirectFromMergeTemplates, redirectFromMoveTemplates } from "../data";

/**
 * @param {string} wikitext Wikitext of a redirect page
 * @returns {string} "merge" if tagged with {{R from merge}}, "move" if tagged with {{R from move}}, or "unknown". Merge has priority.
 */
export function getRedirectReason(wikitext) {
	const templateNames = Template.parseTemplates(wikitext, true).map(
		template => template.name.replace(/^template:/i, "").replace(/_/g, " ").trim().toLowerCase()
	);
	if ( templateNames.some(name => redirectFromMergeTemplates.includes(name)) ) {
		return "merge";
	}
	if ( templateNames.some(name => redirectFromMoveTemplates.includes(name)) ) {
		return "move";
	}
	return "unknown";
}

/**
 * @param {Object} redirection see RedirectList constructor
 * @returns {boolean} actions should be applied to the redirect's target instead of the redirect
 */
export function isFollowed(redirection) {
	return !redirection.reason || redirection.reason === "move";
}

// Class for storing a list of redirects for a discussion, and for resolving redirects to their target
export default class RedirectList {
	/**
	 * Sets up the list of redirections
	 * @param {Object[]} redirections List of redirections (plain objects with `from` and `to` keys for page names)
	 *  @param {string} redirections[].from Name of page that has been redirected
	 *  @param {string} redirections[].to Name of page that is the redirect target
	 *  @param {string} [redirections[].reason] "merge", "move" or "unknown" (see getRedirectReason). Only set for pages being merged at AFD. If it isn't "move", the redirect isn't resolved to its target.
	 *  @param {boolean} [redirections[].isTalkPageRedirect] The talk page of the redirected page is also a redirect. Only set for pages moved during an AFD that are being merged.
	 */
	constructor(redirections) {
		const allRedirections = Array.isArray(redirections) ? redirections : [];
		// List of redirects to resolve, which are plain objects with `from` and `to` keys for page names
		this.list = allRedirections.filter(isFollowed);
		this.mergeSources = allRedirections.filter(redirection => redirection.reason);
		allRedirections.forEach(redirection => {
			mw.Title.exist.set([redirection.from, redirection.to].map(pageName => mw.Title.newFromText(pageName).getPrefixedDb()), true);
		});
	}

	/**
	 * @param {string} resolvedPageName
	 * @returns {Object|undefined} redirection of a page being merged at AFD, if the page was nominated under a name which is now a redirect
	 */
	getMergeSource(resolvedPageName) {
		return this.mergeSources.find(redirection => this.resolveOne(redirection.from) === resolvedPageName);
	}

	/**
	 * Takes a list of page names, and returns the same list
	 * but with any redirected pages resolved to their target page name. 
	 * 
	 * @param {string[]} pageNames Names of pages
	 * @returns {string[]} resolved page names
	 */
	resolve(pageNames) {
		return pageNames
			.map(pageName => {
				const redirect = this.list.find(redirect => redirect.from === pageName);
				return redirect ? redirect.to : pageName;
			});
	}

	/**
	 * Takes a single page names, and returns either the same page name
	 * if not a redirect, or the target page name if it is a redirect. 
	 * 
	 * @param {string} pageName Names of page
	 * @returns {string[]} resolved page names
	 */
	resolveOne(pageName) {
		return this.resolve([pageName])[0];
	}

	/**
	 * Takes a list of page names, and returns the list's talk
	 * pages names after resolving any redirects to their target page. Filters
	 * out pages which are themselves talk pages, or which cannot have talk
	 * pages.
	 * 
	 * @param {string[]} pagesNames names of pages
	 * @returns {string[]} resolved talk page names
	 */
	resolveTalks(pagesNames) {
		return this.resolve(pagesNames)
			.map(pageName => {
				const title = mw.Title.newFromText(pageName);
				return title && title.canHaveTalkPage() && !title.isTalkPage() && title.getTalkPage().getPrefixedText();
			})
			.filter(t => !!t);
	}

	/**
	 * Takes a single page name and returns either that page's talk page name
	 * if its not a redirect, or else the redirect target's talk page name.
	 * Filters out pages which are themselves talk pages, or which cannot have
	 * talk pages.
	 * 
	 * @param {string} pagesName name of page
	 * @returns {string[]} resolved talk page name
	 */
	resolveOneTalk(pagesName) {
		const resolved = this.resolveTalks([pagesName]);
		if (!resolved.length) {
			return [];
		}
		return resolved[0];
	}
	/**
	 * Takes a list of page names, and returns the same list
	 * but with any redirect targets unresolved to their "from" page name. 
	 * 
	 * @param {string[]} pageNames Names of pages
	 * @returns {string[]} unresolved page names
	 */
	unresolve(pageNames) {
		return pageNames
			.map(pageName => {
				const redirect = this.list.find(redirect => redirect.to === pageName);
				return redirect ? redirect.from : pageName;
			});
	}
	/**
	 * Takes a single page names, and returns either the same page name,
	 * or the "from" page name if it is a redirect target. 
	 * 
	 * @param {string} pageName Name of pages
	 * @returns {string[]} unresolved page name
	 */
	unresolveOne(pageName) {
		return this.unresolve([pageName])[0];
	}
}
