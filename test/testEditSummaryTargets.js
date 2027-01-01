/* eslint-env node, mocha */
import assert from "assert";
import { mw } from "../globals";
import CloseDiscussion from "../xfdcloser-src/Controllers/Tasks/CloseDiscussion";
import Discussion from "../xfdcloser-src/Models/Discussion";
import MainWindowModel from "../xfdcloser-src/Models/MainWindowModel";
import Venue from "../xfdcloser-src/Venue";

const noop = () => {};
const widgets = {
	field: { setLabel: noop, setNotices: noop, setWarnings: noop, setErrors: noop },
	progressbar: { setProgress: noop, toggle: noop },
	emit: noop
};

function makeModel(venue, pageNames) {
	const discussion = new Discussion({
		id: "123",
		venue,
		pages: pageNames.map(pageName => mw.Title.newFromText(pageName)),
		discussionPageName: "Wikipedia:Discussion page",
		sectionHeader: "Foo",
		sectionNumber: "1",
		firstCommentDate: new Date("2020-03-18T12:22Z"),
		isOld: true,
		isRelisted: false,
		userIsSysop: true
	});
	return new MainWindowModel({ discussion, type: "close", userIsSysop: true });
}

function getCloseSummary(model) {
	const taskModel = model.taskList.makeItemsForClose().find(task => task.name === "CloseDiscussion");
	const page = {
		content: "===Foo===\ncontent",
		revisions: [{ timestamp: "2020-02-20T03:24:00" }]
	};
	return new CloseDiscussion(taskModel, widgets).transform(page).summary;
}

function getSummariesOfOtherTasks(model) {
	return model.taskList.makeItemsForClose().slice(1).map(task => task.getEditSummary());
}

describe("Edit summaries: target of the result", function() {
	[
		["MFD", Venue.Mfd, "Wikipedia:A", "merge", "Wikipedia:B", [], "merge into [[Wikipedia:B]]"],
		["MFD", Venue.Mfd, "Wikipedia:A", "redirect", "Wikipedia:B", [], "redirect to [[Wikipedia:B]]"],
		["CFD", Venue.Cfd, "Category:A", "merge", "Category:B", [], "merge into [[:Category:B]]"],
		["CFD", Venue.Cfd, "Category:A", "redirect", "Category:B", [], "redirect to [[:Category:B]]"],
		["CFD", Venue.Cfd, "Category:A", "rename", "Category:B", [], "rename to [[:Category:B]]"],
		["TFD", Venue.Tfd, "Template:A", "merge", "Template:B", [], "merge into [[Template:B]]"],
		["TFD", Venue.Tfd, "Template:A", "redirect", "Template:B", [], "redirect to [[Template:B]]"],
		["TFD", Venue.Tfd, "Template:A", "redirect", "Template:B", ["setDeleteFirstResult"], "delete and redirect to [[Template:B]]"],
		["RFD", Venue.Rfd, "A", "retarget", "B#Section", [], "retarget to [[B#Section]]"],
		["RFD", Venue.Rfd, "A", "retarget", "B", ["setSoftResult"], "soft retarget to [[B]]"],
		["RFD", Venue.Rfd, "A", "soft redirect", "B", [], "soft redirect to [[B]]"],
		["RFD", Venue.Rfd, "A", "disambiguate", "B", [], "disambiguate"],
		["FFD", Venue.Ffd, "File:A.png", "keep", "File:B.png", [], "keep"]
	].forEach(([venueName, makeVenue, pageName, resultName, target, optionSetters, expected]) => {
		it(`${venueName}: ${expected}`, function() {
			const model = makeModel(makeVenue(), [pageName]);
			const resultItem = model.result.singleModeResult;
			resultItem.setSelectedResultName(resultName);
			resultItem.setTargetPageName(target);
			optionSetters.forEach(optionSetter => resultItem[optionSetter](true));

			assert.strictEqual(getCloseSummary(model), `/* Foo */ Closed as ${expected}`);
			const otherSummaries = getSummariesOfOtherTasks(model);
			// XFDcloser only closes the discussion at CFD
			assert.strictEqual(otherSummaries.length === 0, venueName === "CFD");
			otherSummaries.forEach(summary => {
				assert.ok(summary.endsWith(`]] closed as ${expected}`), summary);
			});
		});
	});

	it("isn't added if pages have different results", function() {
		const model = makeModel(Venue.Rfd(), ["A", "C"]);
		model.result.setMultimode(true);
		model.result.setResultSummary("retarget A, keep C");
		const [ resultA, resultC ] = model.result.multimodeResults.getItems();
		resultA.setSelectedResultName("retarget");
		resultA.setTargetPageName("B");
		resultC.setSelectedResultName("keep");
		assert.strictEqual(getCloseSummary(model), "/* Foo */ Closed as retarget A, keep C");
		getSummariesOfOtherTasks(model).forEach(summary => {
			assert.ok(summary.endsWith("]] closed as retarget A, keep C"), summary);
		});
	});
});
