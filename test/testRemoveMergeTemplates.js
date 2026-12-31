/* eslint-env node, mocha */
import assert from "assert";
import { $ } from "../globals";
import API from "../xfdcloser-src/api";
import RemoveMergeTemplates from "../xfdcloser-src/Controllers/Tasks/RemoveMergeTemplates";
import TaskItem from "../xfdcloser-src/Models/TaskItem";

const fixtures = require("./fixtures/removeMergeTemplates.json");

// Instantiate without the full constructor since removeMergeTemplatesFromWikicode only uses prototype methods
const task = Object.create(RemoveMergeTemplates.prototype);

describe("RemoveMergeTemplates.removeMergeTemplatesFromWikicode", function() {
	for (const [testName, testCase] of Object.entries(fixtures)) {
		it(testName, function() {
			const { oldWikicode, sourcePage, nominationName, expectedWikicode } = testCase;
			assert.strictEqual(
				task.removeMergeTemplatesFromWikicode(oldWikicode, sourcePage, nominationName),
				expectedWikicode
			);
		});

	}
});

describe("editWithRetry conflict protection", function() {
	it("retains timestamp-based protection for callers that do not provide a revision ID", function() {
		const api = Object.create(API);
		api.get = () => $.Deferred().resolve({
			curtimestamp: "start",
			query: {pages: [{title: "Foo", revisions: [{timestamp: "base", slots: {main: {content: "old"}}}]}]}
		});
		api.postWithToken = (token, query) => {
			assert.strictEqual(query.basetimestamp, "base");
			assert.strictEqual(query.starttimestamp, "start");
			return $.Deferred().resolve({edit: {result: "Success"}});
		};
		return api.editWithRetry("Foo", null, () => ({text: "new"}));
	});
});

describe("RemoveMergeTemplates.doTask", function() {
	let model, controller;
	beforeEach(function() {
		model = {
			aborted: false,
			venue: {type: "afd"},
			discussion: {
				discussionPageName: "Wikipedia:Articles for deletion/Nomination",
				discussionPageLink: "Wikipedia:Articles for deletion/Nomination",
				redirects: {resolveOne: pageName => pageName},
				pages: ["Foo", "Bar", "Missing"]
			},
			result: {getResultText: () => "merge", getFormattedTargetWithPreposition: () => "", getResultsByPage: () => model.getPageResults()},
			steps: { completed: 0, skipped: 0, failed: 0 },
			errors: [],
			warnings: [],
			options: {
				getOptionValues(result) {
					return {action: result === "merge" ? "mergeAndUpdate" : "redirectAndUpdate"};
				}
			},
			connect() {},
			setName(name) { this.name = name; },
			getPageResults() {
				return [
					{pageName: "Foo", selectedResultName: "merge", getFormattedTarget: () => "Target"},
					{pageName: "Bar", selectedResultName: "merge", getFormattedTarget: () => "Target"},
					{pageName: "Missing", selectedResultName: "merge", getFormattedTarget: () => "Missing target"}
				];
			},
			setTotalSteps(total) { this.total = total; },
			setDoing() { this.doing = true; },
			getEditSummary: TaskItem.prototype.getEditSummary,
			trackStep(type) { this.steps[type || "completed"]++; },
			addError(error) { this.errors.push(error); },
			addWarning(warning) { this.warnings.push(warning); },
			setFailed() { this.failed = true; }
		};
		controller = new RemoveMergeTemplates(model, {});
		controller.api = Object.create(API);
		controller.api.queryWithContinue = () => $.Deferred().resolve({backlinks: []});
	});

	it("queries all article and draft backlinks, normalizes titles and edits each page once", function() {
		delete controller.api.queryWithContinue;
		const queries = [];
		controller.api.get = query => {
			queries.push(query);
			if ( queries.length === 1 ) {
				return $.Deferred().resolve({
					query: {backlinks: [{title: "Target"}, {title: "Draft:Other_page"}]},
					continue: {continue: "-||", blcontinue: "next"}
				});
			}
			return $.Deferred().resolve({query: {backlinks: [{title: "Draft:Other page"}, {title: "Another_page"}]}});
		};
		const titles = [];
		controller.api.editWithRetry = (title, params, transform) => {
			titles.push(title);
			const content = "{{Merge from|Foo|discussion=Wikipedia:Articles for deletion/Nomination}}\nText";
			assert.strictEqual(transform({content, revisions: [{revid: 1}]}).text, "Text");
			return $.Deferred().resolve();
		};
		return controller.doTask().then(() => {
			assert.deepStrictEqual(titles, ["Target", "Missing target", "Draft:Other page", "Another page"]);
			assert.strictEqual(queries.length, 2);
			assert.strictEqual(queries[0].list, "backlinks");
			assert.strictEqual(queries[0].bltitle, "Wikipedia:Articles for deletion/Nomination");
			assert.strictEqual(queries[0].blnamespace, "0|118");
			assert.strictEqual(queries[0].bllimit, "max");
			assert.strictEqual(queries[1].blcontinue, "next");
			assert.strictEqual(model.total, 4);
		});
	});

	it("checks backlinks for non-merge outcomes using the source and nomination names", function() {
		model.getPageResults = () => [{pageName: "Foo", selectedResultName: "keep"}];
		model.result.getResultText = () => "keep";
		controller.api.queryWithContinue = () => $.Deferred().resolve({backlinks: [{title: "Draft:Example"}]});
		controller.api.editWithRetry = (title, params, transform) => {
			assert.strictEqual(title, "Draft:Example");
			const edit = transform({
				title: "Draft:Example",
				revisions: [{revid: 1}],
				content: "{{Merge|Foo}}\n[[Wikipedia:Articles for deletion/Nomination]]"
			});
			assert.strictEqual(edit.text, "[[Wikipedia:Articles for deletion/Nomination]]");
			assert.strictEqual(edit.summary, "Removing merge template(s) because [[Wikipedia:Articles for deletion/Nomination]] closed as keep");
			assert.strictEqual(transform({
				title: "Draft:Example",
				revisions: [{revid: 1}],
				content: "{{Merge|discussion=Wikipedia:Articles for deletion/Nomination}}\nText"
			}).text, "Text");
			return $.Deferred().resolve();
		};
		return controller.doTask();
	});

	it("does not edit pages that are being deleted or redirected, but still edits redirect targets", function() {
		model.options.getOptionValues = name => ({action: {delete: "deletePages", redirect: "redirectAndUpdate", keep: "updatePages"}[name]});
		model.getPageResults = () => [
			{pageName: "Foo", selectedResultName: "delete"},
			{pageName: "Bar", selectedResultName: "redirect", getFormattedTarget: () => "Target"},
			{pageName: "Baz_page", selectedResultName: "keep"}
		];
		model.discussion.redirects.resolveOne = pageName => pageName === "Baz_page" ? "Baz page" : pageName;
		controller.api.queryWithContinue = () => $.Deferred().resolve({backlinks: [{title: "Foo"}, {title: "Bar"}, {title: "Baz page"}, {title: "Other"}]});
		const titles = [];
		controller.api.editWithRetry = title => {
			titles.push(title);
			return $.Deferred().resolve();
		};
		return controller.doTask().then(() => {
			assert.deepStrictEqual(titles, ["Target", "Baz page", "Other"]);
		});
	});

	it("fetches each page after the previous edit finishes", function() {
		model.getPageResults = () => [
			{pageName: "Foo", selectedResultName: "merge", getFormattedTarget: () => "First"},
			{pageName: "Gone", selectedResultName: "merge", getFormattedTarget: () => "Deleted"},
			{pageName: "Bar", selectedResultName: "merge", getFormattedTarget: () => "Second"}
		];
		const pages = {
			First: {revid: 1, content: "{{Merge|Foo}}\nFirst page"},
			Second: {revid: 2, content: "{{Merge|Foo}}\nOld second page"}
		};
		const calls = [];
		controller.api.get = query => {
			const title = query.titles;
			calls.push(`read ${title}`);
			if ( title === "Deleted" ) {
				return $.Deferred().resolve({curtimestamp: "start", query: {pages: [{title, missing: true}]}});
			}
			const page = pages[title];
			return $.Deferred().resolve({
				curtimestamp: "start",
				query: {pages: [{title, revisions: [{revid: page.revid, timestamp: "base", slots: {main: {content: page.content}}}]}]}
			});
		};
		controller.api.postWithToken = (token, query) => {
			calls.push(`write ${query.title}`);
			if ( query.title === "First" ) {
				pages.Second = {revid: 3, content: "{{Merge|Foo}}\nFresh second page"};
			} else {
				assert.strictEqual(query.baserevid, 3);
				assert.strictEqual(query.text, "Fresh second page");
			}
			return $.Deferred().resolve({edit: {result: "Success"}});
		};
		return controller.doTask().then(() => {
			assert.deepStrictEqual(calls, ["read First", "write First", "read Deleted", "read Second", "write Second"]);
			assert.deepStrictEqual(model.steps, {completed: 2, skipped: 1, failed: 0});
		});
	});

	it("reports backlink query failures without editing targets", function() {
		controller.api.queryWithContinue = () => $.Deferred().reject("http", {message: "Read failed"});
		controller.api.editWithRetry = () => { throw new Error("No pages should be edited"); };
		controller.logError = () => {};
		return controller.doTask().then(
			() => { throw new Error("Backlink read failure should reject"); },
			() => assert.ok(model.errors[0].includes("Could not read backlinks"))
		);
	});

	it("fetches each target, removes its merge templates, retries conflicts, and skips missing pages", function() {
		let targetReads = 0;
		const edits = [];
		const getPage = title => {
			if ( title === "Missing target" ) return {title, missing: true};
			const content = "{{Being merged from|Foo|discussion=Wikipedia:Articles for deletion/Nomination}}\n" +
				"{{Being merged from|Bar|discussion=Wikipedia:Articles for deletion/Nomination}}\n" +
				`${++targetReads === 1 ? "Original" : "Updated"}`;
			return {title, revisions: [{revid: targetReads, timestamp: `revision${targetReads}`, slots: {main: {content}}}]};
		};
		controller.api.get = query => {
			assert.strictEqual(query.rvprop, "ids|content|timestamp");
			const titles = Array.isArray(query.titles) ? query.titles : [query.titles];
			return $.Deferred().resolve({curtimestamp: "start", query: {pages: titles.map(getPage)}});
		};
		controller.api.postWithToken = (token, query) => {
			assert.strictEqual(token, "csrf");
			edits.push(query);
			if ( query.title === "Target" && edits.filter(edit => edit.title === "Target").length === 1 ) {
				return $.Deferred().reject("editconflict");
			}
			return $.Deferred().resolve({edit: {result: "Success"}});
		};
		return controller.doTask().then(() => {
			assert.strictEqual(model.name, "Removing merge templates");
			assert.strictEqual(model.total, 2);
			assert.strictEqual(model.doing, true);
			assert.deepStrictEqual(model.steps, {completed: 1, skipped: 1, failed: 0});
			assert.deepStrictEqual(model.errors, []);
			const targetEdits = edits.filter(edit => edit.title === "Target");
			assert.strictEqual(targetEdits.length, 2);
			assert.strictEqual(targetEdits[1].text, "Updated");
			assert.strictEqual(targetEdits[1].baserevid, 2);
			assert.ok(!("basetimestamp" in targetEdits[1]));
			assert.strictEqual(targetEdits[1].nocreate, 1);
			assert.strictEqual(targetEdits[1].summary, "Removing merge template(s) because [[Wikipedia:Articles for deletion/Nomination]] closed as merge");
			assert.strictEqual(targetEdits[1].tags, "XFDcloser");
			assert.ok(!edits.some(edit => ["Foo", "Bar", "Missing"].includes(edit.title)));
		});
	});

	for (const redirectContainsTemplate of [false, true]) {
		it(`re-reads a same-user redirect after a conflict (${redirectContainsTemplate ? "with" : "without"} a template)`, function() {
			model.getPageResults = () => [{pageName: "Foo", selectedResultName: "merge", getFormattedTarget: () => "Foo"}];
			let current = {revid: 10, content: "{{Merge|Foo}}\nOld article"};
			const writes = [];
			let reads = 0;
			controller.api.get = query => {
				assert.strictEqual(query.rvprop, "ids|content|timestamp");
				reads++;
				const revision = {revid: current.revid, timestamp: "same-second", slots: {main: {content: current.content}}};
				return $.Deferred().resolve({curtimestamp: "start", query: {pages: [{title: "Foo", revisions: [revision]}]}});
			};
			controller.api.postWithToken = (token, query) => {
				writes.push(query);
				if ( writes.length === 1 ) {
					current = {revid: 11, content: "#REDIRECT [[ABC]]" + (redirectContainsTemplate ? "\n{{Merge|Foo}}" : "")};
				}
				if ( query.baserevid !== current.revid && !("basetimestamp" in query) ) {
					return $.Deferred().reject("editconflict");
				}
				current.content = query.text;
				return $.Deferred().resolve({edit: {result: "Success"}});
			};
			return controller.doTask().then(() => {
				assert.strictEqual(reads, 2);
				assert.deepStrictEqual(writes.map(write => write.baserevid), redirectContainsTemplate ? [10, 11] : [10]);
				assert.ok(writes.every(write => !("basetimestamp" in write)));
				assert.strictEqual(current.content, "#REDIRECT [[ABC]]");
				assert.deepStrictEqual(model.steps, {completed: redirectContainsTemplate ? 1 : 0, skipped: redirectContainsTemplate ? 0 : 1, failed: 0});
			});
		});
	}

	it("does not recreate a page deleted after its revision was fetched", function() {
		model.getPageResults = () => [{pageName: "Foo", selectedResultName: "merge", getFormattedTarget: () => "Foo"}];
		controller.api.get = () => $.Deferred().resolve({
			curtimestamp: "start",
			query: {pages: [{title: "Foo", revisions: [{revid: 10, timestamp: "revision", slots: {main: {content: "{{Merge|Foo}}\nOld article"}}}]}]}
		});
		let recreated = false;
		let attempts = 0;
		controller.api.postWithToken = (token, query) => {
			attempts++;
			if ( query.nocreate ) return $.Deferred().reject("missingtitle");
			recreated = true;
			return $.Deferred().resolve({edit: {result: "Success"}});
		};
		return controller.doTask().then(() => {
			assert.strictEqual(attempts, 1);
			assert.strictEqual(recreated, false);
			assert.deepStrictEqual(model.steps, {completed: 0, skipped: 1, failed: 0});
			assert.deepStrictEqual(model.errors, []);
		});
	});

	it("does not edit when the API omits the base revision ID", function() {
		model.getPageResults = () => [{pageName: "Foo", selectedResultName: "merge", getFormattedTarget: () => "Foo"}];
		controller.api.get = () => $.Deferred().resolve({
			curtimestamp: "start",
			query: {pages: [{title: "Foo", revisions: [{timestamp: "revision", slots: {main: {content: "{{Merge|Foo}}"}}}]}]}
		});
		controller.api.postWithToken = () => { throw new Error("Missing revision ID should not be saved"); };
		controller.logError = () => {};
		return controller.doTask().then(() => {
			assert.deepStrictEqual(model.steps, {completed: 0, skipped: 0, failed: 1});
			assert.ok(model.errors[0].includes("missingBaseRevision"));
		});
	});

	it("removes templates for merge and redirect sources on their targets only", function() {
		model.getPageResults = () => [
			{pageName: "Foo", selectedResultName: "merge", getFormattedTarget: () => "Shared target"},
			{pageName: "Bar", selectedResultName: "redirect", getFormattedTarget: () => "Shared_target"},
			{pageName: "Baz", selectedResultName: "redirect", getFormattedTarget: () => "Other target"},
			{pageName: "Ignored", selectedResultName: "keep", getFormattedTarget: () => {
				throw new Error("Unrelated outcome should not have a target");
			}}
		];
		const titles = [];
		controller.api.editWithRetry = (title, params, transform) => {
			titles.push(title);
			const content = title === "Shared target"
				? "{{Merge from|Foo}}\n{{Merge from|Bar}}\n{{Merge from|Ignored}}\nText"
				: "{{Merge from|Baz}}\nText";
			assert.strictEqual(transform({revisions: [{revid: 1}], content}).text,
				title === "Shared target" ? "{{Merge from|Ignored}}\nText" : "Text");
			return $.Deferred().resolve();
		};
		return controller.doTask().then(() => {
			assert.deepStrictEqual(titles, ["Shared target", "Other target"]);
			assert.strictEqual(model.total, 2);
		});
	});

	it("skips when no relevant outcomes are found", function() {
		model.getPageResults = () => [{pageName: "Foo", selectedResultName: "keep"}];
		controller.api.editWithRetry = () => { throw new Error("No pages should be edited"); };
		return controller.doTask().then(() => {
			assert.strictEqual(model.total, 1);
			assert.deepStrictEqual(model.steps, {completed: 0, skipped: 1, failed: 0});
		});
	});

	it("does not edit targets when automated actions are disabled", function() {
		model.options.getOptionValues = () => ({action: "noActions"});
		controller.api.queryWithContinue = () => { throw new Error("Backlinks should not be queried"); };
		controller.api.editWithRetry = () => { throw new Error("No pages should be edited"); };
		return controller.doTask().then(() => {
			assert.deepStrictEqual(model.steps, {completed: 0, skipped: 1, failed: 0});
		});
	});

	it("excludes disabled outcomes while processing enabled outcomes", function() {
		model.getPageResults = () => [
			{pageName: "Foo", selectedResultName: "merge", getFormattedTarget: () => { throw new Error("Disabled target accessed"); }},
			{pageName: "Bar", selectedResultName: "redirect", getFormattedTarget: () => "Target"}
		];
		model.options.getOptionValues = result => ({action: result === "merge" ? "noActions" : "redirectAndUpdate"});
		controller.api.editWithRetry = title => {
			assert.strictEqual(title, "Target");
			return $.Deferred().resolve();
		};
		return controller.doTask();
	});

	it("skips unchanged pages without saving or warning", function() {
		model.getPageResults = () => [{pageName: "Foo", selectedResultName: "merge", getFormattedTarget: () => "Foo"}];
		controller.api.get = () => $.Deferred().resolve({
			curtimestamp: "start",
			query: {pages: [{title: "Foo", revisions: [{revid: 1, timestamp: "revision", slots: {main: {content: "No templates"}}}]}]}
		});
		controller.api.postWithToken = () => { throw new Error("Unchanged page should not be saved"); };
		return controller.doTask().then(() => {
			assert.deepStrictEqual(model.steps, {completed: 0, skipped: 1, failed: 0});
			assert.deepStrictEqual(model.warnings, []);
		});
	});

	it("reports read failures", function() {
		model.getPageResults = () => [{pageName: "Foo", selectedResultName: "merge", getFormattedTarget: () => "Foo"}];
		controller.api.get = () => $.Deferred().reject("http", {message: "Read failed"});
		controller.logError = () => {};
		return controller.doTask().then(
			() => { throw new Error("Read failure should reject"); },
			() => {
				assert.strictEqual(model.failed, true);
				assert.ok(model.errors[0].includes("Could not read contents"));
			}
		);
	});

	it("does not save after the task is aborted", function() {
		model.aborted = true;
		model.getPageResults = () => [{pageName: "Foo", selectedResultName: "merge", getFormattedTarget: () => "Foo"}];
		controller.api.get = () => $.Deferred().resolve({
			curtimestamp: "start",
			query: {pages: [{title: "Foo", revisions: [{timestamp: "revision", slots: {main: {content: "{{Merge|Foo}}"}}}]}]}
		});
		controller.api.postWithToken = () => { throw new Error("Aborted task should not save"); };
		return controller.doTask().then(
			() => { throw new Error("Aborted task should reject"); },
			code => assert.strictEqual(code, "aborted")
		);
	});
});
