/* eslint-env node, mocha */
import assert from "assert";
import { mw } from "../globals";
import MainWindowModel from "../xfdcloser-src/Models/MainWindowModel";
import Discussion from "../xfdcloser-src/Models/Discussion";
import Venue from "../xfdcloser-src/Venue";

describe("SanityChecks: merging a page into itself", function() {
	const fooWarning = "<a href=\"/wiki/Foo\" target=\"_blank\">Foo</a> will be merged into itself. Check that the merge target is correct.";
	const barWarning = "<a href=\"/wiki/Bar\" target=\"_blank\">Bar</a> will be merged into itself. Check that the merge target is correct.";
	const makeModel = (venue, pageNames) => new MainWindowModel({
		discussion: new Discussion({
			id: "123",
			venue,
			pages: pageNames.map(pageName => mw.Title.newFromText(pageName)),
			discussionPageName: "Wikipedia:Articles for deletion/Foo",
			sectionHeader: "Foo",
			sectionNumber: "1",
			firstCommentDate: new Date(2020, 5, 1),
			isOld: true,
			isRelisted: false
		}),
		type: "close",
		userIsSysop: true
	});
	const getWarnings = model => model.sanityChecks.getWarnings().filter(warning => warning.includes("merged into itself"));
	const setSingleResult = (model, resultName, target) => {
		model.result.singleModeResult.setSelectedResultName(resultName);
		model.result.singleModeResult.setTargetPageName(target);
	};
	const setMultipleMerges = (model, targets) => {
		model.result.setMultimode(true);
		model.result.multimodeResults.getItems().forEach((item, index) => {
			item.setSelectedResultName("merge");
			item.setTargetPageName(targets[index]);
		});
	};

	it("warns if the only nominated page is the target", function() {
		const model = makeModel(Venue.Afd(), ["Foo"]);
		setSingleResult(model, "merge", "Foo");
		assert.deepStrictEqual(getWarnings(model), [fooWarning]);
	});
	it("warns if the target is written differently or has a section", function() {
		const model = makeModel(Venue.Afd(), ["Foo bar"]);
		setSingleResult(model, "merge", "foo_bar#History");
		assert.strictEqual(getWarnings(model).length, 1);
	});
	it("warns at MFD", function() {
		const model = makeModel(Venue.Mfd(), ["Wikipedia:Foo"]);
		setSingleResult(model, "merge", "Wikipedia:Foo");
		assert.strictEqual(getWarnings(model).length, 1);
	});
	it("warns for each page if several pages are each merged into themselves", function() {
		const model = makeModel(Venue.Afd(), ["Foo", "Bar"]);
		setMultipleMerges(model, ["Foo", "Bar"]);
		assert.deepStrictEqual(getWarnings(model), [fooWarning, barWarning]);
	});
	it("only warns for the page that is merged into itself if there are several targets", function() {
		const model = makeModel(Venue.Afd(), ["Foo", "Bar"]);
		setMultipleMerges(model, ["Foo", "Qux"]);
		assert.deepStrictEqual(getWarnings(model), [fooWarning]);
	});
	it("doesn't warn if another page is merged into the target", function() {
		const model = makeModel(Venue.Afd(), ["Foo", "Bar"]);
		setSingleResult(model, "merge", "Bar");
		assert.deepStrictEqual(getWarnings(model), []);
	});
	it("doesn't warn if the target is a different page", function() {
		const model = makeModel(Venue.Afd(), ["Foo"]);
		setSingleResult(model, "merge", "Qux");
		assert.deepStrictEqual(getWarnings(model), []);
	});
	it("doesn't warn for other results", function() {
		const model = makeModel(Venue.Afd(), ["Foo"]);
		setSingleResult(model, "redirect", "Foo");
		assert.deepStrictEqual(getWarnings(model), []);
	});
	it("doesn't warn at TFD", function() {
		const model = makeModel(Venue.Tfd(), ["Template:Foo"]);
		setSingleResult(model, "merge", "Template:Foo");
		assert.deepStrictEqual(getWarnings(model), []);
	});
});
