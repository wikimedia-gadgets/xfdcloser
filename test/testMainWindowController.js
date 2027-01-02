/* eslint-env node, mocha */
import assert from "assert";
import { $, mw, OO } from "../globals";
import API from "../xfdcloser-src/api";
import MainWindowController from "../xfdcloser-src/Controllers/MainWindowController";
import MainWindowModel from "../xfdcloser-src/Models/MainWindowModel";
import Discussion from "../xfdcloser-src/Models/Discussion";
import Venue from "../xfdcloser-src/Venue";

describe("MainWindowController: saving when nominated pages are redirects", function() {
	const originalProcess = OO.ui.Process;
	const originalError = OO.ui.Error;
	const originalGet = API.get;
	let model, controller, resolvedPagesWhenTasksStarted;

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
		constructor(message) {
			this.message = message;
		}
	}
	const respondLater = response => () => {
		const deferred = $.Deferred();
		setTimeout(() => deferred.resolve(response), 5);
		return deferred.promise();
	};

	beforeEach(function() {
		OO.ui.Process = MockProcess;
		OO.ui.Error = MockError;
		model = new MainWindowModel({
			discussion: new Discussion({
				id: "123",
				venue: Venue.Afd(),
				pages: [mw.Title.newFromText("Old name"), mw.Title.newFromText("New name"), mw.Title.newFromText("Other page")],
				discussionPageName: "Wikipedia:Articles for deletion/Old name",
				sectionHeader: "Old name",
				sectionNumber: "1",
				firstCommentDate: new Date(2020, 5, 1),
				isOld: true,
				isRelisted: false
			}),
			type: "close",
			userIsSysop: true
		});
		model.result.singleModeResult.setSelectedResultName("keep");
		// The user has already continued past the warnings
		model.sanityChecks.setShowWarnings(false);
		model.sanityChecks.setShowRedirections(false);
		resolvedPagesWhenTasksStarted = null;
		model.startTasks = () => {
			const addOldXfdTask = model.taskList.makeItemsForClose().find(task => task.name === "AddOldXfd");
			resolvedPagesWhenTasksStarted = {
				pages: addOldXfdTask.getResolvedPageNames(),
				talkpages: addOldXfdTask.getResolvedTalkpagesNames()
			};
		};
		controller = new MainWindowController(model, {
			setErrorsLabels: () => {},
			updateSize: () => {}
		});
		controller.updateFromModel = () => {};
	});
	afterEach(function() {
		OO.ui.Process = originalProcess;
		OO.ui.Error = originalError;
		API.get = originalGet;
	});

	it("resolves redirects to their targets before starting tasks, without repeating pages", async function() {
		API.get = respondLater({
			query: {
				redirects: [{ from: "Old name", to: "New name" }],
				pages: [{ title: "New name", talkid: 1 }, { title: "Other page", talkid: 2 }]
			}
		});
		await controller.getActionProcess("save").execute();
		assert.deepStrictEqual(resolvedPagesWhenTasksStarted, {
			pages: ["New name", "Other page"],
			talkpages: ["Talk:New name", "Talk:Other page"]
		});
	});

	it("shows an error and does not start tasks if redirects can't be checked", async function() {
		API.get = () => $.Deferred().reject("http", {});
		await assert.rejects(
			async () => controller.getActionProcess("save").execute(),
			error => error instanceof MockError && error.message === "Could not check whether the nominated pages are redirects (http error)."
		);
		assert.strictEqual(resolvedPagesWhenTasksStarted, null);
	});

	it("shows an error if redirects can't be checked for the redirection warning", async function() {
		model.sanityChecks.setShowRedirections(true);
		API.get = () => $.Deferred().reject("toomanyvalues", {});
		await assert.rejects(
			async () => controller.getActionProcess("save").execute(),
			error => error instanceof MockError && error.message === "Could not check whether the nominated pages are redirects (toomanyvalues error)."
		);
		assert.strictEqual(resolvedPagesWhenTasksStarted, null);
	});
});

describe("MainWindowController: \"Reload the page when done\" preference", function() {
	const originalUser = mw.user;
	const discussionPageName = "Wikipedia:Articles for deletion/Foo";
	let model, controller, closedWindowData;

	function setPreference(reloadWhenDone) {
		mw.user = { options: { get: () => JSON.stringify({ reloadWhenDone }) } };
	}
	function setUpWindow(currentPageName) {
		model = new MainWindowModel({
			discussion: new Discussion({
				id: "123",
				venue: Venue.Afd(),
				pages: [mw.Title.newFromText("Foo")],
				discussionPageName,
				currentPageName,
				sectionHeader: "Foo",
				sectionNumber: "1",
				firstCommentDate: new Date(2020, 5, 1),
				isRelisted: false
			}),
			type: "close",
			userIsSysop: true
		});
		model.result.singleModeResult.setSelectedResultName("keep");
		model.taskList.resetItems();
		closedWindowData = [];
		controller = new MainWindowController(model, {
			setErrorsLabels: () => {},
			updateSize: () => {},
			close: data => closedWindowData.push(data)
		});
		controller.updateFromModel = controller.finishAutomatically;
	}
	function completeTasks() {
		model.taskList.getItems().forEach(task => {
			task.trackStep();
			task.setDone();
		});
		model.taskList.onItemUpdate();
	}

	beforeEach(function() {
		setPreference(true);
		setUpWindow(discussionPageName);
	});
	afterEach(function() {
		mw.user = originalUser;
	});

	it("closes the window once, and asks for a reload, when all tasks are done", function() {
		completeTasks();
		model.taskList.onItemUpdate();
		assert.strictEqual(closedWindowData.length, 1);
		assert.strictEqual(closedWindowData[0].success, true);
		assert.strictEqual(closedWindowData[0].reloadPage, true);
	});
	it("does not close the window while tasks are unfinished", function() {
		model.taskList.getItems()[0].trackStep();
		model.taskList.getItems()[0].setDone();
		model.taskList.onItemUpdate();
		assert.strictEqual(closedWindowData.length, 0);
	});
	it("still closes the window automatically if there are only warnings", function() {
		model.taskList.getItems()[0].addWarning("None found");
		completeTasks();
		assert.strictEqual(closedWindowData.length, 1);
	});
	it("waits for the user to close the window if there are errors", function() {
		model.taskList.getItems()[0].addError("Could not edit page");
		completeTasks();
		assert.strictEqual(closedWindowData.length, 0);
		controller.finish();
		assert.strictEqual(closedWindowData[0].reloadPage, true);
	});
	it("does nothing if tasks are aborted", function() {
		model.taskList.abort();
		assert.strictEqual(closedWindowData.length, 0);
		controller.finish();
		assert.strictEqual(closedWindowData[0].aborted, true);
		assert.strictEqual(closedWindowData[0].reloadPage, false);
	});
	it("does nothing on a log page", function() {
		setUpWindow("Wikipedia:Articles for deletion/Log/2027 January 1");
		completeTasks();
		assert.strictEqual(closedWindowData.length, 0);
		controller.finish();
		assert.strictEqual(closedWindowData[0].reloadPage, false);
	});
	it("does nothing if the preference is off", function() {
		setPreference(false);
		completeTasks();
		assert.strictEqual(closedWindowData.length, 0);
		controller.finish();
		assert.strictEqual(closedWindowData[0].reloadPage, false);
	});
	it("is off by default", function() {
		mw.user = { options: { get: () => null } };
		completeTasks();
		assert.strictEqual(closedWindowData.length, 0);
	});
});
