/* eslint-env node, mocha */
import assert from "assert";
import { $, mw, OO } from "../globals";
import API from "../xfdcloser-src/api";
import config from "../xfdcloser-src/config";
import AddOldXfd from "../xfdcloser-src/Controllers/Tasks/AddOldXfd";
import AddReverseMergeTemplates from "../xfdcloser-src/Controllers/Tasks/AddReverseMergeTemplates";
import CloseDiscussion from "../xfdcloser-src/Controllers/Tasks/CloseDiscussion";
import RemoveMergeTemplates from "../xfdcloser-src/Controllers/Tasks/RemoveMergeTemplates";
import MainWindowController from "../xfdcloser-src/Controllers/MainWindowController";
import Discussion from "../xfdcloser-src/Models/Discussion";
import MainWindowModel from "../xfdcloser-src/Models/MainWindowModel";
import Venue from "../xfdcloser-src/Venue";
import { dmyDateString } from "../xfdcloser-src/util";

const noop = () => {};
const widgets = {
	field: { setLabel: noop, setNotices: noop, setWarnings: noop, setErrors: noop },
	progressbar: { setProgress: noop, toggle: noop },
	emit: noop
};

function makeModel(pageNames = ["Nominated"], venue = Venue.Afd()) {
	const discussion = new Discussion({
		id: "123",
		venue,
		pages: pageNames.map(pageName => mw.Title.newFromText(pageName)),
		discussionPageName: "Wikipedia:Articles for deletion/Nominated",
		sectionHeader: "Nominated",
		sectionNumber: "1",
		firstCommentDate: new Date("2020-03-18T12:22Z"),
		isOld: true,
		isRelisted: false,
		userIsSysop: true
	});
	discussion.nominationDate = discussion.firstCommentDate;
	mw.Title.exist.set(discussion.pages.map(page => page.getPrefixedDb()), true);
	return new MainWindowModel({ discussion, type: "close", userIsSysop: true });
}

function setReverseMerge(model, sources) {
	const resultItem = model.result.singleModeResult;
	resultItem.setSelectedResultName("merge");
	resultItem.setReverseResult(true);
	sources.forEach((source, index) => {
		if ( index > 0 ) resultItem.addMergeSourceInput();
		resultItem.setMergeSourceInput(index, source);
	});
	return resultItem;
}

function findTask(model, taskName) {
	return model.taskList.makeItemsForClose().find(task => task.name === taskName);
}

describe("Reverse merge: form", function() {
	it("is only offered for merges at AFD with one nominated page", function() {
		const isOffered = (model, resultName) => {
			model.result.singleModeResult.setSelectedResultName(resultName);
			return model.result.singleModeResult.showReverseResult;
		};
		assert.strictEqual(isOffered(makeModel(), "merge"), true);
		assert.strictEqual(isOffered(makeModel(), "redirect"), false);
		assert.strictEqual(isOffered(makeModel(["Nominated", "Other"]), "merge"), false);
		assert.strictEqual(isOffered(makeModel([]), "merge"), false);
		assert.strictEqual(isOffered(makeModel(["Wikipedia:Nominated"], Venue.Mfd()), "merge"), false);
	});
	[
		["the first page is empty", ["", "B"], false],
		["a page is invalid", ["A", "B|C"], false],
		["a page is the nominated page", ["A", "nominated#History"], false],
		["additional pages are empty", ["A", "", " "], true],
		["all pages are valid", ["A", "B"], true]
	].forEach(([description, sources, expected]) => {
		it(`${expected ? "allows" : "doesn't allow"} closing if ${description}`, function() {
			const model = makeModel();
			setReverseMerge(model, sources);
			assert.strictEqual(model.result.isValid, expected);
		});
	});
	it("shows an error if a page to merge from is the nominated page", function() {
		const resultItem = setReverseMerge(makeModel(), ["Nominated"]);
		assert.strictEqual(resultItem.isMergedFromNominatedPage, true);
		resultItem.setMergeSourceInput(0, "A");
		assert.strictEqual(resultItem.isMergedFromNominatedPage, false);
	});
	it("allows up to 20 pages to merge from", function() {
		const resultItem = setReverseMerge(makeModel(), ["A"]);
		for (let i = 0; i < 30; i++) {
			resultItem.addMergeSourceInput();
		}
		assert.strictEqual(resultItem.mergeSourceInputs.length, 20);
		assert.strictEqual(resultItem.canAddMergeSource, false);
	});
	it("removes the right page", function() {
		const resultItem = setReverseMerge(makeModel(), ["A", "B", "C"]);
		resultItem.removeMergeSourceInput(1);
		assert.deepStrictEqual(resultItem.mergeSources, ["A", "C"]);
	});
	it("goes back to the normal target when unchecked", function() {
		const model = makeModel();
		const resultItem = setReverseMerge(model, ["A"]);
		resultItem.setTargetPageName("Target");
		assert.strictEqual(model.result.getFormattedTargetWithPreposition(), " [[A]] into [[Nominated]]");
		resultItem.setReverseResult(false);
		assert.strictEqual(model.result.getResultText(), "merge");
		assert.strictEqual(model.result.getFormattedTargetWithPreposition(), " into [[Target]]");
	});
});

describe("Reverse merge: result text", function() {
	[
		[["A"], false, false, "'''reverse merge''' [[A]] into [[Nominated]]"],
		[["A"], true, false, "'''soft reverse merge''' from [[A]] into [[Nominated]]"],
		[["A"], false, true, "'''reverse merge selectively''' from [[A]] into [[Nominated]]"],
		[["A"], true, true, "'''soft reverse merge selectively''' from [[A]] into [[Nominated]]"],
		[["A", "", "B"], false, false, "'''reverse merge''' [[A]] and [[B]] into [[Nominated]]"],
		[["A", "B#Section", "C"], false, false, "'''reverse merge''' [[A]], [[B#Section]], and [[C]] into [[Nominated]]"],
		[["A", "a", "B", "A"], false, false, "'''reverse merge''' [[A]] and [[B]] into [[Nominated]]"]
	].forEach(([sources, isSoft, isSelectively, expected]) => {
		it(expected, function() {
			const model = makeModel();
			const resultItem = setReverseMerge(model, sources);
			resultItem.setSoftResult(isSoft);
			resultItem.setSelectivelyResult(isSelectively);
			model.result.setRationale("");
			assert.strictEqual(model.result.previewWikitext, `The result of the discussion was ${expected}.`);
		});
	});
	it("is used in the closing statement and its edit summary", function() {
		const model = makeModel();
		setReverseMerge(model, ["A", "B"]);
		const task = new CloseDiscussion(findTask(model, "CloseDiscussion"), widgets);
		const { text, summary } = task.transform({
			content: "===[[:Nominated]]===\ncontent",
			revisions: [{ timestamp: "2020-02-20T03:24:00" }]
		});
		const expected = `{{subst:Afd top|'''reverse merge'''}} [[A]] and [[B]] into [[Nominated]]. ${config.user.sig}
===[[:Nominated]]===
content
{{subst:Afd bottom}}`;
		assert.strictEqual(text, expected);
		assert.strictEqual(summary, "/* Nominated */ Closed as reverse merge [[A]] and [[B]] into [[Nominated]]");
	});
	it("is used in a new banner", function() {
		const model = makeModel();
		setReverseMerge(model, ["A", "B"]);
		const task = new AddOldXfd(findTask(model, "AddOldXfd"), widgets);
		const wikitext = "Discussion";
		const expected = "{{Old XfD multi |date=18 March 2020 |result='''reverse merge''' [[A]] and [[B]] into [[Nominated]] |page=Nominated}}\nDiscussion";
		assert.strictEqual(task.makeNewWikitext(wikitext, "Talk:Nominated"), expected);
	});
	it("is used in an existing banner", function() {
		const model = makeModel();
		setReverseMerge(model, ["A"]);
		const task = new AddOldXfd(findTask(model, "AddOldXfd"), widgets);
		const wikitext = "{{Old XfD multi |date=1 June 2010 |result='''keep''' |page=Foo}}";
		const expected = "{{Old XfD multi |date=1 June 2010 |result='''keep''' |page=Foo |date2=18 March 2020 |result2='''Reverse merge''' [[A]] into [[Nominated]] |page2=Nominated}}";
		assert.strictEqual(task.makeNewWikitext(wikitext, "Talk:Nominated"), expected);
	});
	it("is shortened in edit summaries that would be too long", function() {
		const model = makeModel();
		const longName = "Long name ".repeat(15).trim();
		setReverseMerge(model, ["A", `B ${longName}`, `C ${longName}`, `D ${longName}`]);
		assert.strictEqual(
			findTask(model, "AddOldXfd").getEditSummary(),
			"[[Wikipedia:Articles for deletion/Nominated]] closed as reverse merge [[A]] and 3 other pages into [[Nominated]]"
		);
		model.result.singleModeResult.removeMergeSourceInput(3);
		model.result.singleModeResult.removeMergeSourceInput(2);
		assert.strictEqual(
			model.result.getEditSummaryText(50),
			"reverse merge [[A]] and 1 other page into [[Nominated]]"
		);
	});
});

describe("Reverse merge: tasks", function() {
	const today = dmyDateString(new Date());
	const summary = "[[Wikipedia:Articles for deletion/Nominated]] closed as reverse merge [[A]] and [[B]] into [[Nominated]]";

	async function runTask(model, Task, taskName, wiki) {
		const taskModel = findTask(model, taskName);
		const task = new Task(taskModel, widgets);
		const edits = {};
		const editPage = async (title, transform, onSuccess, onFail) => {
			const page = wiki[title] === undefined ? { title, missing: true } : { title, content: wiki[title], revisions: [{ revid: 10 }] };
			try {
				edits[title] = await new Promise((resolve, reject) => $.when(transform(page)).then(resolve, reject));
				onSuccess({ edit: { title } });
			} catch (code) {
				onFail(code, null, title);
			}
		};
		task.api = {
			editWithRetry: (titles, params, transform, onSuccess, onFail) => {
				const deferred = $.Deferred();
				Promise.all([].concat(titles).map(title => editPage(title, transform, onSuccess, onFail))).then(() => deferred.resolve());
				return deferred.promise();
			},
			queryWithContinue: () => $.Deferred().resolve({ backlinks: [{ title: "Nominated" }] })
		};
		await task.doTask();
		return { edits, errors: taskModel.errors };
	}

	it("tags the nominated page, its talk page, and each page to merge from", async function() {
		const model = makeModel();
		setReverseMerge(model, ["A", "B"]);
		const { edits, errors } = await runTask(model, AddReverseMergeTemplates, "AddReverseMergeTemplates", {
			"Nominated": "Nominated article",
			"Talk:Nominated": "Discussion",
			"A": "Article A",
			"B": "Article B"
		});
		assert.deepStrictEqual(edits, {
			"Nominated": {
				text: "{{Being merged from|A|B|discussion=Nominated|date={{subst:CURRENTMONTHNAME}} {{subst:CURRENTYEAR}}}}\nNominated article",
				summary
			},
			"Talk:Nominated": { prependtext: `{{Afd-merge from|A|B|discussion=Nominated|date=${today}}}\n`, summary },
			"A": { prependtext: `{{Afd-merge to|Nominated|discussion=Nominated|date=${today}}}\n`, summary, nocreate: 1 },
			"B": { prependtext: `{{Afd-merge to|Nominated|discussion=Nominated|date=${today}}}\n`, summary, nocreate: 1 }
		});
		assert.deepStrictEqual(errors, []);
	});
	it("tags the targets of redirects, and doesn't create missing pages", async function() {
		const model = makeModel();
		setReverseMerge(model, ["A", "B"]);
		model.discussion.setRedirects([{ from: "A", to: "New A" }]);
		const { edits, errors } = await runTask(model, AddReverseMergeTemplates, "AddReverseMergeTemplates", {
			"Nominated": "Nominated article",
			"New A": "Article A"
		});
		assert.deepStrictEqual(Object.keys(edits).sort(), ["New A", "Nominated", "Talk:Nominated"]);
		assert.strictEqual(
			edits["Nominated"].text,
			"{{Being merged from|New A|B|discussion=Nominated|date={{subst:CURRENTMONTHNAME}} {{subst:CURRENTYEAR}}}}\nNominated article"
		);
		assert.deepStrictEqual(errors, ["<a href=\"/wiki/B\" target=\"_blank\">B</a> does not exist, and will not be edited"]);
	});
	it("numbers the template parameters if a page name has an equals sign", async function() {
		const model = makeModel();
		setReverseMerge(model, ["E=mc2", "B"]);
		const { edits } = await runTask(model, AddReverseMergeTemplates, "AddReverseMergeTemplates", { "Nominated": "", "E=mc2": "", "B": "" });
		assert.strictEqual(edits["Talk:Nominated"].prependtext, `{{Afd-merge from|1=E=mc2|2=B|discussion=Nominated|date=${today}}}\n`);
	});
	it("removes this discussion's old merge tags from the pages to merge from, but not unrelated ones", async function() {
		const model = makeModel();
		setReverseMerge(model, ["A"]);
		const { edits } = await runTask(model, RemoveMergeTemplates, "RemoveMergeTemplates", {
			"Nominated": "{{Merge to|A|discuss=Wikipedia:Articles for deletion/Nominated}}\nNominated article",
			"A": "{{Merge from|Nominated|discuss=Wikipedia:Articles for deletion/Nominated}}\n{{Merge from|Unrelated|discuss=Talk:A#Merge}}\nArticle A"
		});
		assert.strictEqual(edits["Nominated"].text, "Nominated article");
		assert.strictEqual(edits["A"].text, "{{Merge from|Unrelated|discuss=Talk:A#Merge}}\nArticle A");
	});
	it("adds merge templates after the banner, since both are on the same talk page", function() {
		const model = makeModel();
		setReverseMerge(model, ["A"]);
		const tasks = model.taskList.makeItemsForClose();
		const addMergeTask = tasks.find(task => task.name === "AddReverseMergeTemplates");
		const addOldXfdTask = tasks.find(task => task.name === "AddOldXfd");
		assert.ok(!tasks.some(task => task.name === "AddMergeTemplates"));
		tasks.filter(task => task !== addMergeTask && task !== addOldXfdTask).forEach(task => {
			task.trackStep();
			task.setDone();
		});
		assert.strictEqual(addMergeTask.canProceed(), false);
		addOldXfdTask.trackStep();
		addOldXfdTask.setDone();
		assert.strictEqual(addMergeTask.canProceed(), true);
	});
});

describe("Reverse merge: checks before closing", function() {
	const originalProcess = OO.ui.Process;
	const originalError = OO.ui.Error;
	const originalGet = API.get;
	const link = pageName => `<a href="/wiki/${pageName}" target="_blank">${pageName}</a>`;
	let model, controller, tasksStarted;

	// Minimal version of OO.ui.Process, which runs each step after the previous step's promise is resolved
	class MockProcess {
		constructor() {
			this.steps = [];
		}
		next(step) {
			this.steps.push(step);
			return this;
		}
		execute() {
			return this.steps.reduce((previous, step) => previous.then(() => step()), $.Deferred().resolve());
		}
	}
	class MockError {
		constructor(message, options) {
			this.html = message.html();
			this.options = options;
		}
	}
	// `redirects` is an object with page names as keys, and their targets as values
	function mockWiki(existingPageNames, redirects) {
		API.get = ({ titles }) => $.Deferred().resolve({
			query: {
				redirects: titles.filter(title => redirects[title]).map(title => ({ from: title, to: redirects[title] })),
				pages: titles.map(title => redirects[title] || title).map(title => ({ title, ...(existingPageNames.includes(title) ? {} : { missing: true }) }))
			}
		});
	}
	async function getErrorsFromSaving() {
		try {
			await controller.getActionProcess("save").execute();
			return [];
		} catch (errors) {
			return errors;
		}
	}

	beforeEach(function() {
		OO.ui.Process = MockProcess;
		OO.ui.Error = MockError;
		model = makeModel();
		tasksStarted = false;
		model.startTasks = () => { tasksStarted = true; };
		controller = new MainWindowController(model, { setErrorsLabels: noop, updateSize: noop });
		controller.updateFromModel = noop;
	});
	afterEach(function() {
		OO.ui.Process = originalProcess;
		OO.ui.Error = originalError;
		API.get = originalGet;
	});

	it("starts the tasks if there are no problems", async function() {
		setReverseMerge(model, ["A"]);
		mockWiki(["Nominated", "A"], {});
		assert.deepStrictEqual(await getErrorsFromSaving(), []);
		assert.strictEqual(tasksStarted, true);
	});
	it("doesn't allow merging from a redirect to the nominated page", async function() {
		setReverseMerge(model, ["A"]);
		mockWiki(["Nominated"], { "A": "Nominated" });
		const expected = [{
			html: `${link("A")} is the same page as the nominated page, because one of them redirects to the other. "${link("Nominated")}" is the nominated page, so it can't be merged from. In a reverse merge, other pages are merged <em>into</em> the nominated page. Enter a different page, or uncheck "Reverse merge" if you want to merge the nominated page into another page.`,
			options: { recoverable: false }
		}];
		assert.deepStrictEqual((await getErrorsFromSaving()).map(error => ({ ...error })), expected);
		assert.strictEqual((await getErrorsFromSaving()).length, 1, "still not allowed when trying again");
		assert.strictEqual(tasksStarted, false);
	});
	it("warns once about missing pages and redirects to other pages, then allows closing", async function() {
		setReverseMerge(model, ["A", "B"]);
		mockWiki(["Nominated", "New"], { "A": "New" });
		const expected = [
			{
				html: `${link("A")} is a redirect, so its target page ${link("New")} will be tagged for merging instead. Check that you entered the right page to merge from.`,
				options: { warning: true }
			},
			{
				html: `${link("B")} does not exist, so it can't be tagged for merging. Check that you entered the right page to merge from.`,
				options: { warning: true }
			}
		];
		assert.deepStrictEqual((await getErrorsFromSaving()).map(error => ({ ...error })), expected);
		assert.strictEqual(tasksStarted, false);
		assert.deepStrictEqual(await getErrorsFromSaving(), []);
		assert.strictEqual(tasksStarted, true);
		assert.strictEqual(model.discussion.redirects.resolveOne("A"), "New");
	});
});
