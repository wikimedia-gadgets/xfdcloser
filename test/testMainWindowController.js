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

	const respondWithRedirect = respondLater({
		query: {
			redirects: [{ from: "Old name", to: "New name" }],
			pages: [{ title: "Old name", revisions: [{ slots: { main: { content: "#REDIRECT [[New name]]" } } }] }]
		}
	});

	it("shows the redirection warning if the result isn't merge", async function() {
		model.sanityChecks.setShowRedirections(true);
		API.get = respondWithRedirect;
		await assert.rejects(
			async () => controller.getActionProcess("save").execute(),
			error => error instanceof MockError && error.message.text().startsWith("Actions will be applied to this redirect's target page.")
		);
		assert.strictEqual(resolvedPagesWhenTasksStarted, null);
	});

	it("doesn't show the redirection warning for pages being merged at AFD", async function() {
		model.result.singleModeResult.setSelectedResultName("merge");
		model.result.singleModeResult.setTargetPageName("Target page");
		model.sanityChecks.setShowRedirections(true);
		API.get = respondWithRedirect;
		await controller.getActionProcess("save").execute();
		assert.notStrictEqual(resolvedPagesWhenTasksStarted, null);
	});
});
