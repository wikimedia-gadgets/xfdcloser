/* eslint-env node, mocha */
import assert from "assert";
import { $ } from "../globals";
import EditQueue from "../xfdcloser-src/EditQueue";
import { rejection, timeout } from "../xfdcloser-src/util";

const neverAborted = () => false;
const getLimitedRights = () => $.Deferred().resolve(["edit"]);
const getUnlimitedRights = () => $.Deferred().resolve(["edit", "noratelimit"]);

describe("EditQueue", function() {
	let activeCount, maxActiveCount, startTimes;
	const sendSlowRequest = () => {
		startTimes.push(Date.now());
		activeCount++;
		maxActiveCount = Math.max(maxActiveCount, activeCount);
		return timeout(10).then(() => { activeCount--; });
	};
	beforeEach(function() {
		activeCount = 0;
		maxActiveCount = 0;
		startTimes = [];
	});

	it("sends one paced request at a time for users with an edit limit", function() {
		const queue = new EditQueue(getLimitedRights, { pacedInterval: 40 });
		const requests = [1, 2, 3].map(() => queue.add(sendSlowRequest, neverAborted));
		return $.when(...requests).then(() => {
			assert.strictEqual(maxActiveCount, 1);
			assert.ok(startTimes[1] - startTimes[0] >= 39);
			assert.ok(startTimes[2] - startTimes[1] >= 39);
		});
	});
	it("paces requests if the user's rights can't be read", function() {
		const queue = new EditQueue(() => rejection("http"), { pacedInterval: 40 });
		const requests = [1, 2].map(() => queue.add(sendSlowRequest, neverAborted));
		return $.when(...requests).then(() => {
			assert.strictEqual(maxActiveCount, 1);
			assert.ok(startTimes[1] - startTimes[0] >= 39);
		});
	});
	it("sends up to 3 requests at a time for users with noratelimit", function() {
		const queue = new EditQueue(getUnlimitedRights, { pacedInterval: 60 * 1000 });
		const requests = [1, 2, 3, 4, 5, 6, 7].map(() => queue.add(sendSlowRequest, neverAborted));
		return $.when(...requests).then(() => {
			assert.strictEqual(startTimes.length, 7);
			assert.strictEqual(maxActiveCount, 3);
		});
	});
	it("passes on the response, or the error code and details", function() {
		const queue = new EditQueue(getUnlimitedRights);
		return queue.add(() => $.Deferred().resolve("data", "xhr"), neverAborted)
			.then((...response) => assert.deepStrictEqual(response, ["data", "xhr"]))
			.then(() => queue.add(() => rejection("protectedpage", "details"), neverAborted))
			.then(
				() => assert.fail("should be rejected"),
				(...error) => assert.deepStrictEqual(error, ["protectedpage", "details"])
			);
	});
	it("waits, then resends the same request first when rate limited", function() {
		const queue = new EditQueue(getLimitedRights, { pacedInterval: 0, rateLimitPause: 50 });
		const sent = [];
		const sendFirst = () => {
			sent.push("first");
			startTimes.push(Date.now());
			return sent.length === 1 ? rejection("ratelimited") : $.Deferred().resolve();
		};
		const sendSecond = () => {
			sent.push("second");
			return $.Deferred().resolve();
		};
		return $.when(queue.add(sendFirst, neverAborted), queue.add(sendSecond, neverAborted)).then(() => {
			assert.deepStrictEqual(sent, ["first", "first", "second"]);
			assert.ok(startTimes[1] - startTimes[0] >= 49);
		});
	});
	it("gives up after being rate limited 6 times, and continues with the next request", function() {
		const queue = new EditQueue(getLimitedRights, { pacedInterval: 0, rateLimitPause: 1 });
		let attempts = 0;
		const limitedRequest = queue.add(() => {
			attempts++;
			return rejection("ratelimited");
		}, neverAborted);
		const nextRequest = queue.add(() => $.Deferred().resolve("saved"), neverAborted);
		return limitedRequest.then(
			() => assert.fail("should be rejected"),
			code => {
				assert.strictEqual(code, "ratelimited");
				assert.strictEqual(attempts, 6);
				return nextRequest;
			}
		).then(response => assert.strictEqual(response, "saved"));
	});
	it("doesn't send waiting requests once they are aborted", function() {
		const queue = new EditQueue(getLimitedRights, { pacedInterval: 10 });
		let aborted = false;
		const firstRequest = queue.add(() => {
			aborted = true;
			return $.Deferred().resolve();
		}, () => aborted);
		const abortedRequest = queue.add(() => assert.fail("should not be sent"), () => aborted);
		const otherRequest = queue.add(() => $.Deferred().resolve("sent"), neverAborted);
		return firstRequest
			.then(() => abortedRequest)
			.then(
				() => assert.fail("should be rejected"),
				code => {
					assert.strictEqual(code, "aborted");
					return otherRequest;
				}
			).then(response => assert.strictEqual(response, "sent"));
	});
});
