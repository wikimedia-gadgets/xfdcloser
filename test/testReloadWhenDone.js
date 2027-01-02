/* eslint-env node, mocha */
import assert from "assert";
import { mw } from "../globals";
import MainWindowController from "../xfdcloser-src/Controllers/MainWindowController";
import MainWindowModel from "../xfdcloser-src/Models/MainWindowModel";
import Discussion from "../xfdcloser-src/Models/Discussion";
import Venue from "../xfdcloser-src/Venue";

describe("\"Reload the page when done\" preference", function() {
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
