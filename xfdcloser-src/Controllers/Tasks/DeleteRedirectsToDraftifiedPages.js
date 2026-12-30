import DeleteRedirects from "./DeleteRedirects";
// <nowiki>

/**
 * Delete redirects only to those pages which were actually moved to draftspace, as redirects to any page that could not be moved are still needed.
 */
export default class DeleteRedirectsToDraftifiedPages extends DeleteRedirects {
	getTargetPageNames() {
		return this.model.discussion.draftifiedPagesNames;
	}
}
// </nowiki>
