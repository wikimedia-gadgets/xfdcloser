import { $ } from "../globals";
// <nowiki>

// Most Wikimedia wikis allow 90 edits per minute. One per second leaves room for other edits by the user.
const PACED_INTERVAL = 1000;
// Users with the noratelimit right have no edit limit, but the API guidelines advise at most 3 requests at once.
const UNPACED_MAX_ACTIVE = 3;
const RATE_LIMIT_PAUSE = 30 * 1000;
const MAX_RATE_LIMIT_RETRIES = 5;

/**
 * Sends edits (and other write requests) in order, no faster than the user's rate limit allows
 */
class EditQueue {
	/**
	 * @param {Function} getRights returns a promise of an array of the user's rights
	 * @param {Object} [intervals] in milliseconds
	 *  @param {Number} [intervals.pacedInterval] minimum time between the starts of requests, for users with an edit limit
	 *  @param {Number} [intervals.rateLimitPause] how long to wait after hitting the rate limit
	 */
	constructor(getRights, { pacedInterval = PACED_INTERVAL, rateLimitPause = RATE_LIMIT_PAUSE } = {}) {
		this.getRights = getRights;
		this.rateLimitPause = rateLimitPause;
		// Used unless the user turns out to have the noratelimit right
		this.maxActive = 1;
		this.minInterval = pacedInterval;
		this.waitingItems = [];
		this.activeCount = 0;
		this.nextStartTime = 0;
	}

	/**
	 * @param {Function} sendRequest sends the request, and returns a promise
	 * @param {Function} isAborted returns true if the request should no longer be sent
	 * @returns {Promise} settled the same way as the request's promise, or rejected with "aborted" if the request wasn't sent
	 */
	add(sendRequest, isAborted) {
		const deferred = $.Deferred();
		this.waitingItems.push({ sendRequest, isAborted, deferred, rateLimitRetries: 0 });
		this.loadLimits().then(() => this.startWaitingItems());
		return deferred.promise();
	}

	loadLimits() {
		if ( !this.limitsPromise ) {
			this.limitsPromise = this.getRights().then(
				rights => {
					if ( rights.includes("noratelimit") ) {
						this.maxActive = UNPACED_MAX_ACTIVE;
						this.minInterval = 0;
					}
				},
				() => $.Deferred().resolve()
			);
		}
		return this.limitsPromise;
	}

	startWaitingItems() {
		this.rejectAbortedItems();
		while ( this.waitingItems.length && this.activeCount < this.maxActive ) {
			const delay = this.nextStartTime - Date.now();
			if ( delay > 0 ) {
				clearTimeout(this.timer);
				this.timer = setTimeout(() => this.startWaitingItems(), delay);
				return;
			}
			this.startItem(this.waitingItems.shift());
		}
	}

	rejectAbortedItems() {
		const abortedItems = this.waitingItems.filter(item => item.isAborted());
		this.waitingItems = this.waitingItems.filter(item => !abortedItems.includes(item));
		abortedItems.forEach(item => item.deferred.reject("aborted"));
	}

	startItem(item) {
		this.activeCount++;
		this.nextStartTime = Date.now() + this.minInterval;
		$.Deferred().resolve().then(item.sendRequest).then(
			(...response) => {
				item.deferred.resolve(...response);
				this.finishItem();
			},
			(code, ...errorDetails) => {
				if ( code === "ratelimited" && item.rateLimitRetries < MAX_RATE_LIMIT_RETRIES ) {
					this.retryAfterPause(item);
				} else {
					item.deferred.reject(code, ...errorDetails);
				}
				this.finishItem();
			}
		);
	}

	retryAfterPause(item) {
		item.rateLimitRetries++;
		this.waitingItems.unshift(item);
		this.nextStartTime = Date.now() + this.rateLimitPause;
	}

	finishItem() {
		this.activeCount--;
		this.startWaitingItems();
	}
}

export default EditQueue;
// </nowiki>
