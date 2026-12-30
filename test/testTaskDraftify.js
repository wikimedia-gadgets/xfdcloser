/* eslint-env node, mocha */
import assert from "assert";
import { $, mw, OO } from "../globals";
import api from "../xfdcloser-src/api";
import Draftify from "../xfdcloser-src/Controllers/Tasks/Draftify";
import DeleteRedirectsToDraftifiedPages from "../xfdcloser-src/Controllers/Tasks/DeleteRedirectsToDraftifiedPages";
import TaskItem from "../xfdcloser-src/Models/TaskItem";
import TaskList from "../xfdcloser-src/Models/TaskList";
import Discussion from "../xfdcloser-src/Models/Discussion";
import Venue from "../xfdcloser-src/Venue";
import Result from "../xfdcloser-src/Models/Result";
import Options from "../xfdcloser-src/Models/Options";
import { rejection } from "../xfdcloser-src/util";

// Mock widgets
const noop = () => {};
const widgets = {
	field: {
		setLabel: noop,
		setNotices: noop,
		setWarnings: noop,
		setErrors: noop,
	},
	progressbar: {
		setProgress: noop,
		toggle: noop
	},
	emit: noop
};

const nominationTemplate = `<!-- Please do not remove or change this AfD message until the discussion has been closed. -->
{{Article for deletion/dated|page=Foo|timestamp=20261201000000|year=2026|month=December|day=1|substed=yes}}
<!-- Once discussion is closed, please place on talk page: {{Old AfD multi|page=Foo|date=1 December 2026|result='''keep'''}} -->
<!-- End of AfD message, feel free to edit beyond this point -->
`;

describe("Draftify", function() {
	let discussion, result, options, model, task, moves, edits, prompts, originalPrompt;

	const setup = ({pageNames, userIsSysop}) => {
		discussion = new Discussion({
			id: "id",
			venue: Venue.Afd(),
			pages: pageNames.map(t => mw.Title.newFromText(t)),
			discussionPageName: "Wikipedia:Articles for deletion/Foo",
			sectionHeader: "Foo",
			sectionNumber: 1,
			firstCommentDate: new Date("2026-12-01T12:22Z"),
			isRelisted: false,
			userIsSysop
		});
		result = new Result({ discussion, type: "close", userIsSysop });
		options = new Options({ result, venue: discussion.venue, userIsSysop });
		result.singleModeResult.setSelectedResultName("draftify");
		model = new TaskItem({
			taskName: "Draftify",
			relaventPageNames: discussion.pagesNames,
			discussion,
			result,
			options
		});
		task = new Draftify(model, widgets);
		moves = [];
		edits = [];
		task.api = {
			get: ({titles}) => $.Deferred().resolve({query: {pages: [{title: titles, ns: 0}]}}),
			movePage: (from, to) => {
				moves.push([from, to]);
				return $.Deferred().resolve({from, to, redirectcreated: !userIsSysop});
			},
			editWithRetry: (title, getParams, transform, onEachSuccess) => {
				edits.push({title, ...transform({title, content: `${nominationTemplate}'''Foo''' is a thing.`})});
				if (onEachSuccess) onEachSuccess();
				return $.Deferred().resolve();
			}
		};
	};

	beforeEach(function() {
		setup({pageNames: ["Foo"], userIsSysop: true});
		prompts = [];
		originalPrompt = OO.ui.prompt;
	});
	afterEach(function() {
		OO.ui.prompt = originalPrompt;
	});

	const answerPromptsWith = (...answers) => {
		OO.ui.prompt = message => {
			prompts.push(message);
			return $.Deferred().resolve(answers.shift());
		};
	};
	const failMovesTo = (occupiedTitle, code) => {
		const { movePage } = task.api;
		task.api.movePage = (from, to) => to === occupiedTitle ? rejection(code, {}) : movePage(from, to);
	};

	describe("draft wikitext", function() {
		it("replaces the nomination template with the draft template", function() {
			const { text } = task.transformDraft({content: `${nominationTemplate}'''Foo''' is a thing.`});
			assert.strictEqual(text, "{{Draft article|nomove=yes}}\n'''Foo''' is a thing.\n{{subst:Drafts moved from mainspace}}");
		});
		it("omits the draft template when the option is off", function() {
			options.getOptions("draftify").setOptionValue("addDraftTemplate", false);
			const { text } = task.transformDraft({content: "Text"});
			assert.strictEqual(text, "Text\n{{subst:Drafts moved from mainspace}}");
		});
		it("rejects missing pages and multiple nomination templates", function() {
			const bareNominationTemplate = "{{Article for deletion/dated|page=Foo}}\n";
			return task.transformDraft({missing: true}).then(assert.fail, code => {
				assert.strictEqual(code, "doesNotExist");
				return task.transformDraft({content: `${bareNominationTemplate}Text\n${bareNominationTemplate}`});
			}).then(assert.fail, code => assert.strictEqual(code, "couldNotUpdate"));
		});
		it("wraps consecutive categories together", function() {
			assert.strictEqual(
				Draftify.wrapCategories("Text\n\n[[Category:Foo]]\n[[category:Bar|$1]]\n\n{{Stub}}"),
				"Text\n\n{{Draft categories|\n[[Category:Foo]]\n[[category:Bar|$1]]\n}}\n\n{{Stub}}"
			);
		});
		it("leaves links to categories and already wrapped categories alone", function() {
			["See [[:Category:Foo]].", "{{Draft categories|\n[[Category:Foo]]\n}}"].forEach(
				wikitext => assert.strictEqual(Draftify.wrapCategories(wikitext), wikitext)
			);
		});
	});

	describe("task", function() {
		it("moves the page, then edits the draft", function() {
			return task.doTask().then(() => {
				assert.deepStrictEqual(moves, [["Foo", "Draft:Foo"]]);
				assert.deepStrictEqual(edits.map(edit => edit.title), ["Draft:Foo"]);
				assert.deepStrictEqual(discussion.draftifiedPagesNames, ["Foo"]);
				assert.strictEqual(model.steps.completed, 1);
			});
		});
		it("tags the redirect when one was left behind", function() {
			setup({pageNames: ["Foo"], userIsSysop: false});
			return task.doTask().then(() => {
				assert.deepStrictEqual(edits.map(edit => edit.title), ["Draft:Foo", "Foo", "Foo"]);
				assert.strictEqual(edits[1].prependtext, "{{Db-r2}}\n");
				assert.strictEqual(edits[2].prependtext, "");
			});
		});
		it("moves the target when the nominated page is a redirect", function() {
			task.api.get = () => $.Deferred().resolve({query: {pages: [{title: "New name", ns: 0}]}});
			return task.doTask().then(() => {
				assert.deepStrictEqual(moves, [["New name", "Draft:New name"]]);
			});
		});
		it("does not move pages that are missing or outside mainspace", function() {
			setup({pageNames: ["Foo", "Bar"], userIsSysop: true});
			const pages = {Foo: {title: "Foo", ns: 0, missing: true}, Bar: {title: "Draft:Bar", ns: 118}};
			task.api.get = ({titles}) => $.Deferred().resolve({query: {pages: [pages[titles]]}});
			return task.doTask().then(() => {
				assert.deepStrictEqual(moves, []);
				assert.strictEqual(model.errors.length, 2);
				assert.strictEqual(model.steps.failed, 2);
			});
		});
		["articleexists", "redirectexists"].forEach(code => {
			it(`asks for another title until given a valid draft title (${code})`, function() {
				failMovesTo("Draft:Foo", code);
				answerPromptsWith("Not a draft", "draft:Foo_(thing)");
				return task.doTask().then(() => {
					assert.strictEqual(prompts.length, 2);
					assert.deepStrictEqual(moves, [["Foo", "Draft:Foo (thing)"]]);
					assert.deepStrictEqual(edits.map(edit => edit.title), ["Draft:Foo (thing)"]);
				});
			});
		});
		it("leaves the article alone when the prompt is cancelled", function() {
			failMovesTo("Draft:Foo", "articleexists");
			answerPromptsWith(null);
			return task.doTask().then(() => {
				assert.deepStrictEqual(edits, []);
				assert.strictEqual(model.steps.skipped, 1);
				assert.strictEqual(model.warnings.length, 2);
			});
		});
		it("continues with other pages when a move fails", function() {
			setup({pageNames: ["Foo", "Bar"], userIsSysop: true});
			failMovesTo("Draft:Foo", "protectedpage");
			return task.doTask().then(() => {
				assert.deepStrictEqual(edits.map(edit => edit.title), ["Draft:Bar"]);
				assert.deepStrictEqual(discussion.draftifiedPagesNames, ["Bar"]);
				assert.strictEqual(model.steps.failed, 1);
				assert.strictEqual(model.steps.completed, 1);
			});
		});
		it("warns when the talk page could not be moved", function() {
			task.api.movePage = (from, to) => $.Deferred().resolve({from, to, redirectcreated: false, "talkmove-errors": [{}]});
			return task.doTask().then(() => assert.strictEqual(model.warnings.length, 1));
		});
	});

	describe("redirect deletion", function() {
		let queriedTitles;
		beforeEach(function() {
			setup({pageNames: ["Foo", "Bar"], userIsSysop: true});
			task = new DeleteRedirectsToDraftifiedPages(model, widgets);
			queriedTitles = null;
			task.api = {
				queryWithContinue: ({titles}) => {
					queriedTitles = titles;
					return $.Deferred().resolve({});
				}
			};
		});
		it("only covers pages that were moved", function() {
			discussion.draftifiedPagesNames.push("Bar");
			return task.doTask().then(assert.fail, () => assert.deepStrictEqual(queriedTitles, ["Bar"]));
		});
		it("does nothing when no pages were moved", function() {
			return task.doTask().then(assert.fail, () => assert.strictEqual(queriedTitles, null));
		});
	});

	describe("task list", function() {
		const makeTasks = () => new TaskList({discussion, result, options}).makeItemsForClose();
		const taskNames = () => makeTasks().map(item => item.taskName);
		const finish = item => {
			item.trackStep();
			item.setDone();
		};

		it("tags talk pages, then moves pages, then deletes redirects, then removes merge templates", function() {
			const [close, tagTalk, draftify, deleteRedirects, removeMergeTemplates] = makeTasks();
			assert.deepStrictEqual(
				[close, tagTalk, draftify, deleteRedirects, removeMergeTemplates].map(item => item.taskName),
				["CloseDiscussion", "AddOldXfd", "Draftify", "DeleteRedirectsToDraftifiedPages", "RemoveMergeTemplates"]
			);
			finish(close);
			assert.strictEqual(tagTalk.starting, true);
			assert.strictEqual(draftify.starting, false);
			finish(tagTalk);
			assert.strictEqual(draftify.starting, true);
			assert.strictEqual(deleteRedirects.starting, false);
			finish(draftify);
			assert.strictEqual(deleteRedirects.starting, true);
			assert.strictEqual(removeMergeTemplates.starting, false);
			finish(deleteRedirects);
			assert.strictEqual(removeMergeTemplates.starting, true);
		});
		it("does not delete redirects when that option is off", function() {
			options.getOptions("draftify").setOptionValue("deleteRedir", false);
			assert.ok(!taskNames().includes("DeleteRedirectsToDraftifiedPages"));
		});
		it("does not delete redirects for non-admins", function() {
			setup({pageNames: ["Foo"], userIsSysop: false});
			assert.ok(taskNames().includes("Draftify"));
			assert.ok(!taskNames().includes("DeleteRedirectsToDraftifiedPages"));
		});
		it("only closes the discussion when there are no automated actions", function() {
			options.getOptions("draftify").setSelectedActionName("noActions");
			assert.deepStrictEqual(taskNames(), ["CloseDiscussion"]);
		});
	});

	it("sends move requests with talk page, redirect suppression and edit tag", function() {
		const originalPostWithToken = api.postWithToken;
		let query;
		api.postWithToken = (token, params) => {
			query = params;
			return $.Deferred().resolve({move: {to: "Draft:Foo"}});
		};
		return api.movePage("Foo", "Draft:Foo", {reason: "Reason"}).then(move => {
			assert.strictEqual(move.to, "Draft:Foo");
			assert.strictEqual(query.action, "move");
			assert.strictEqual(query.movetalk, 1);
			assert.strictEqual(query.noredirect, 1);
			assert.strictEqual(query.tags, "XFDcloser");
			assert.strictEqual(query.formatversion, "2");
			assert.strictEqual(query.reason, "Reason");
		}).always(() => { api.postWithToken = originalPostWithToken; });
	});
});
