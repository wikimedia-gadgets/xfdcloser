/* eslint-env node, mocha */
import assert from "assert";
import { $, mw } from "../globals";
import API from "../xfdcloser-src/api";
import SanityChecks from "../xfdcloser-src/Models/SanityChecks";
import { rejection } from "../xfdcloser-src/util";

const makePageNames = count => Array.from({ length: count }, (_item, index) => `Page ${index + 1}`);
const makePage = title => ({
	title,
	revisions: [{ revid: 123, timestamp: "base", slots: { main: { content: "old" } } }]
});
const addText = () => ({ text: "new" });

describe("API.editWithRetry", function() {
	let api, events, failures;
	const onEachFail = (code, _error, title) => failures.push(`${code}: ${title}`);
	beforeEach(function() {
		events = [];
		failures = [];
		api = API.withAbortCheck(() => false);
		api.editQueue = { add: sendRequest => sendRequest() };
		api.get = query => {
			const titles = [].concat(query.titles);
			events.push(`read ${titles.length}`);
			return $.Deferred().resolve({ curtimestamp: "start", query: { pages: titles.map(makePage) } });
		};
		api.postWithToken = (_token, query) => {
			events.push(`edit ${query.title}`);
			return $.Deferred().resolve({ edit: { result: "Success" } });
		};
	});

	it("reads 50 pages at a time, after editing the previous 50", function() {
		return api.editWithRetry(makePageNames(120), null, addText).then(() => {
			const readIndexes = events.flatMap((event, index) => event.startsWith("read") ? [index] : []);
			assert.deepStrictEqual(readIndexes, [0, 51, 102]);
			assert.strictEqual(events[102], "read 20");
			assert.strictEqual(events.length, 123);
		});
	});
	it("edits a page once if it is listed twice", function() {
		return api.editWithRetry(["Foo", "Foo"], null, addText).then(
			() => assert.deepStrictEqual(events, ["read 1", "edit Foo"])
		);
	});
	it("uses the revision ID to detect conflicts, including with the user's own edits", function() {
		api.postWithToken = (_token, query) => {
			assert.strictEqual(query.baserevid, 123);
			assert.strictEqual("basetimestamp" in query, false);
			return $.Deferred().resolve({});
		};
		return api.editWithRetry("Foo", null, addText);
	});
	it("doesn't use the revision of a redirect when editing its target", function() {
		api.postWithToken = (_token, query) => {
			assert.strictEqual("baserevid" in query, false);
			assert.strictEqual("basetimestamp" in query, false);
			return $.Deferred().resolve({});
		};
		return api.editWithRetry("Foo", null, () => ({ text: "new", redirect: 1 }));
	});
	it("reads the page again after an edit conflict", function() {
		let attempts = 0;
		api.postWithToken = () => {
			attempts++;
			return attempts === 1 ? rejection("editconflict") : $.Deferred().resolve({});
		};
		return api.editWithRetry("Foo", null, addText, null, onEachFail).then(() => {
			assert.strictEqual(attempts, 2);
			assert.deepStrictEqual(events, ["read 1", "read 1"]);
			assert.deepStrictEqual(failures, []);
		});
	});
	it("gives up after 3 edit conflict retries", function() {
		let attempts = 0;
		api.postWithToken = () => {
			attempts++;
			return rejection("editconflict");
		};
		return api.editWithRetry("Foo", null, addText, null, onEachFail).then(
			() => assert.fail("should be rejected"),
			(errortype, count) => {
				assert.strictEqual(errortype, "write");
				assert.strictEqual(count, 1);
				assert.strictEqual(attempts, 4);
				assert.deepStrictEqual(failures, ["editconflict: Foo"]);
			}
		);
	});
	it("retries once after a connection error", function() {
		let attempts = 0;
		api.postWithToken = () => {
			attempts++;
			return rejection("http");
		};
		return api.editWithRetry("Foo", null, addText, null, onEachFail).then(
			() => assert.fail("should be rejected"),
			() => {
				assert.strictEqual(attempts, 2);
				assert.deepStrictEqual(failures, ["http: Foo"]);
			}
		);
	});
	it("reports pages that couldn't be edited, and edits the rest", function() {
		api.postWithToken = (_token, query) => query.title === "Page 2" ? rejection("protectedpage") : $.Deferred().resolve({});
		let successes = 0;
		return api.editWithRetry(makePageNames(60), null, addText, () => { successes++; }, onEachFail).then(
			() => assert.fail("should be rejected"),
			(errortype, count) => {
				assert.strictEqual(errortype, "write");
				assert.strictEqual(count, 1);
				assert.strictEqual(successes, 59);
				assert.deepStrictEqual(failures, ["protectedpage: Page 2"]);
			}
		);
	});
	it("rejects with the API error if pages can't be read", function() {
		api.get = () => rejection("toomanyvalues", "details");
		return api.editWithRetry("Foo", null, addText).then(
			() => assert.fail("should be rejected"),
			(...error) => assert.deepStrictEqual(error, ["read", "toomanyvalues", "details"])
		);
	});
	it("stops sending edits when aborted", function() {
		let aborted = false;
		const abortableApi = api.withAbortCheck(() => aborted);
		abortableApi.editQueue = API.editQueue;
		const abortAfterFirstEdit = () => { aborted = true; };
		return abortableApi.editWithRetry(makePageNames(20), null, addText, abortAfterFirstEdit, onEachFail).then(
			() => assert.fail("should be rejected"),
			(_errortype, count) => {
				const editCount = events.filter(event => event.startsWith("edit")).length;
				assert.ok(editCount < 10, `${editCount} edits were sent`);
				assert.strictEqual(editCount + count, 20);
				assert.strictEqual(failures[failures.length - 1], "aborted: Page 20");
			}
		);
	});
});

describe("API.deleteWithRetry", function() {
	it("stops sending deletions when aborted", function() {
		let aborted = false;
		let deletionCount = 0;
		const api = API.withAbortCheck(() => aborted);
		api.postWithEditToken = () => {
			deletionCount++;
			aborted = true;
			return $.Deferred().resolve({});
		};
		return api.deleteWithRetry(makePageNames(20), { reason: "" }).then(
			() => assert.fail("should be rejected"),
			(_errortype, count) => {
				assert.ok(deletionCount <= 3, `${deletionCount} deletions were sent`);
				assert.strictEqual(deletionCount + count, 20);
			}
		);
	});
});

describe("SanityChecks.getRedirections", function() {
	afterEach(function() {
		delete API.get;
	});
	it("checks 50 pages at a time, and combines the redirects", function() {
		const batchSizes = [];
		API.get = query => {
			batchSizes.push(query.titles.length);
			const lastTitle = query.titles[query.titles.length - 1];
			return $.Deferred().resolve({ query: { pages: [], redirects: [{ from: lastTitle, to: "Target" }] } });
		};
		const sanityChecks = Object.create(SanityChecks.prototype);
		sanityChecks.discussion = { venue: {}, pagesNames: makePageNames(69).map(name => mw.Title.newFromText(name).getPrefixedText()) };
		return sanityChecks.getRedirections().then(redirections => {
			assert.deepStrictEqual(batchSizes, [50, 19]);
			assert.deepStrictEqual(redirections, [{ from: "Page 50", to: "Target" }, { from: "Page 69", to: "Target" }]);
		});
	});
});
