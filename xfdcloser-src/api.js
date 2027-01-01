import { $, mw } from "../globals";
import config from "./config";
import EditQueue from "./EditQueue";
import { chunkArray, mapInSequence, recursiveMerge, rejection, uniqueArray } from "./util";
import * as prefs from "./prefs";

// <nowiki>

const MAX_TITLES_PER_QUERY = 50;
const MAX_CONFLICT_RETRIES = 3;

/**
 * Extends the mw.Api class with additional methods, and simplifies the
 * constcructor
 */
class API extends mw.Api {
	/**
	 * @param {String} apiUserAgent 
	 */
	constructor(apiUserAgent) {
		super({ ajax: { headers: { "Api-User-Agent": apiUserAgent } } });
		this.editQueue = new EditQueue(() => mw.user.getRights());
	}

	/**
	 * @returns {Boolean} true if waiting edits should no longer be sent. Overridden by #withAbortCheck
	 */
	isAborted() {
		return false;
	}

	/**
	 * @param {Function} isAborted returns true if waiting edits should no longer be sent
	 * @returns {API} the same API (sharing one edit queue), which cancels its waiting edits once isAborted returns true
	 */
	withAbortCheck(isAborted) {
		return Object.assign(Object.create(this), { isAborted });
	}

	/**
	 * Send an edit when the edit queue reaches it
	 * @param {Object} params
	 * @returns {Promise}
	 */
	queueEdit(params) {
		return this.editQueue.add(
			() => this.postWithToken("csrf", params),
			() => this.isAborted()
		);
	}

	/**
	 * Edits pages in batches. Each batch is only read once the previous batch has been edited, so that the wikitext is recent.
	 *
	 * @param {String|String[]} titles
	 * @param {Object|null} [getParams] additional parameters for the api query
	 * @param {Function} transform function that is passed a simplifiedPage object,
	 *  and returns edit parameters as a key-value pair object (or a promise of one)
	 * @param {Function} onEachSuccess callback for each successful edit
	 * @param {Function} onEachFail callback for each failed edit
	 * @returns {Promise} resolved if all edits were successful, rejected if there were failures
	 */
	editWithRetry(titles, getParams, transform, onEachSuccess, onEachFail) {
		if (!titles || titles.length === 0) {
			throw new Error("No titles specified for editWithRetry");
		}
		const job = {
			getParams,
			transform,
			onEachSuccess: onEachSuccess || $.noop,
			onEachFail: onEachFail || $.noop,
			watchlist: prefs.get("watchlist")
		};
		const batches = Array.isArray(titles)
			? chunkArray(uniqueArray(titles), MAX_TITLES_PER_QUERY)
			: [titles];
		return mapInSequence(batches, batch => this.editBatch(batch, job)).then(batchResults => {
			const errors = batchResults.flat().filter(result => !result.success);
			if (errors.length > 0) {
				return rejection("write", errors.length, errors);
			}
		});
	}

	/**
	 * @param {String|String[]} titles
	 * @param {Object} job see #editWithRetry
	 * @returns {Promise<Object[]>} results of the edits, each with a `success` key
	 */
	editBatch(titles, job) {
		return this.readPages(titles, job.getParams).then(({ pages, starttime }) => {
			const editPromises = pages.map(page => this.editPage(page, starttime, job, 0));
			return $.when.apply(null, editPromises).then((...results) => results);
		});
	}

	/**
	 * @param {String|String[]} titles
	 * @param {Object|null} getParams additional parameters for the api query
	 * @param {Boolean} [isRetry]
	 * @returns {Promise<Object>} {pages, starttime}
	 */
	readPages(titles, getParams, isRetry) {
		return this.get({
			action: "query",
			format: "json",
			formatversion: "2",
			curtimestamp: 1,
			titles: titles,
			prop: "revisions|info",
			rvprop: "ids|content|timestamp",
			rvslots: "main",
			...getParams
		}).then(
			response => ({
				pages: response.query.pages.map(page => ({
					...page,
					content: page.revisions && page.revisions[0].slots.main.content
				})),
				starttime: response.curtimestamp
			}),
			(code, error) => isRetry
				? rejection("read", code, error)
				: this.readPages(titles, getParams, true)
		);
	}

	/**
	 * @param {Object} page
	 * @param {String} starttime
	 * @param {Object} job see #editWithRetry
	 * @param {Number} conflictRetries how many times the edit has been retried because of an edit conflict
	 * @returns {Promise<Object>} always resolved, with a `success` key
	 */
	editPage(page, starttime, job, conflictRetries) {
		return $.when( job.transform(page) )
			.then(editParams => this.saveEdit(API.makeEditQuery(page, starttime, job.watchlist, editParams)))
			.then(
				data => {
					job.onEachSuccess(data);
					return { success: true };
				},
				(code, error) => code === "editconflict" && conflictRetries < MAX_CONFLICT_RETRIES
					? this.retryAfterConflict(page.title, job, conflictRetries + 1)
					: API.handleFailedEdit(code, error, page.title, job)
			);
	}

	retryAfterConflict(title, job, conflictRetries) {
		return this.readPages(title, job.getParams).then(
			({ pages, starttime }) => this.editPage(pages[0], starttime, job, conflictRetries),
			(_errortype, code, error) => API.handleFailedEdit(code, error, title, job)
		);
	}

	static handleFailedEdit(code, error, title, job) {
		job.onEachFail(code, error, title);
		return $.Deferred().resolve({ success: false, code, error, title });
	}

	static makeEditQuery(page, starttime, watchlist, editParams) {
		return {
			action: "edit",
			title: page.title,
			tags: config.editTag,
			watchlist,
			// Protect against errors and conflicts
			assert: "user",
			starttimestamp: starttime,
			...API.getConflictParams(page, editParams),
			...editParams
		};
	}

	static getConflictParams(page, editParams) {
		const revision = page.revisions && page.revisions[0];
		// The revision of a redirect should not be used if editing the redirect's target
		if ( !revision || editParams.redirect ) {
			return {};
		}
		// Prefer the revision ID, because a basetimestamp would cause MediaWiki to ignore conflicts with our own edits.
		return revision.revid ? { baserevid: revision.revid } : { basetimestamp: revision.timestamp };
	}

	saveEdit(query) {
		return this.queueEdit(query).catch((code, error) => code === "http"
			? this.queueEdit(query)
			: rejection(code, error)
		);
	}

	/**
	 * @param {String|String[]|Number|Number[]} pages pages to be deleted, either:
	 * - page titles as strings
	 * - page ids as numbers
	 * @param {Object} options options to send with the Api request
	 *  @param {String} options.reason deletion reason for logs
	 * @param {Function} onEachSuccess callback for each successful deletion
	 * @param {Function} onEachFail callback for each failed deletion
	 * @returns {Promise} resolved if all deleted successfully, rejected if there were failures
	 */
	deleteWithRetry(pages, options, onEachSuccess, onEachFail) {
		const deletePage = (titleOrId, isRetry) => {
			const baseQuery = {action: "delete", tags: config.editTag};
			if (typeof titleOrId === "number") {
				baseQuery.pageid = titleOrId;
			} else {
				baseQuery.title = titleOrId;
			}
			return this.editQueue.add(
				() => this.postWithEditToken({...baseQuery, ...options}),
				() => this.isAborted()
			).then(
				(response) => {
					if (onEachSuccess) {
						onEachSuccess(response);
					}
					return {success: true};
				},
				(code, error) => {
					if (!isRetry && code !== "aborted") {
						return deletePage(titleOrId, true);
					}
					if (onEachFail) {
						onEachFail(code, error, titleOrId);
					}
					return {success: false, code, error, title:titleOrId};
				}
			);
		};
		
		const deletionPromises = Array.isArray(pages)
			? pages.map(page => deletePage(page))
			: [deletePage(pages)];
		
		return $.when.apply(null, deletionPromises)
			.then(function() {
				var args = Array.prototype.slice.call(arguments);
				var errors = args.filter(function(arg) {
					return !arg.success;
				});
				if (errors.length > 0) {
					return rejection("delete", errors.length, errors);
				}
			});
	}

	/**
	 * @param {Object} params query parameters
	 * @param {String} [method] method for sending query, default if not specified is "get"
	 * @returns {Promise} recursively merged query responses 
	 */
	queryWithContinue(params, method) {
		const baseQuery = {
			action: "query",
			format: "json",
			formatversion: "2",
			...params
		};
		const doQuery = (query, previousResult) => this[method||"get"](query).then(response => {
			const result = previousResult
				? recursiveMerge(previousResult, response.query)
				: response.query;
			if (response.continue) {
				return doQuery({...baseQuery, ...response.continue}, result);
			}
			return result;
		});

		return doQuery(baseQuery);
	}
}

const api = new API("XFDcloser ( https://en.wikipedia.org/wiki/WP:XFDC )");

export default api;
export { MAX_TITLES_PER_QUERY };
// </nowiki>
