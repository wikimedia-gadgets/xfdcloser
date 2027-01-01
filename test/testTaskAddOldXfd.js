/* eslint-env node, mocha */
import assert from "assert";
import { mw } from "../globals";
import AddOldXfd from "../xfdcloser-src/Controllers/Tasks/AddOldXfd";
import TaskItem from "../xfdcloser-src/Models/TaskItem";
import Discussion from "../xfdcloser-src/Models/Discussion";
import Venue from "../xfdcloser-src/Venue";
import Result from "../xfdcloser-src/Models/Result";
import Options from "../xfdcloser-src/Models/Options";
import { dateFromUserInput, uppercaseFirstLetter } from "../xfdcloser-src/util";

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

describe("dateFromUserInput", function() {
	it("handles dmy input", function() {
		assert.ok(dateFromUserInput("18 March 2020"));
	});
	it("handles mdy input", function() {
		assert.ok(dateFromUserInput("March 18, 2020"));
	});
	it("handles ymd input", function() {
		assert.ok(dateFromUserInput("2020 March 18"));
	});
});

describe("AddBeingDeleted", function() {
	let discussion, result, options, model, task, summary;
	beforeEach(function() {
		discussion = new Discussion({
			id: "id",
			venue: Venue.Tfd(),
			pages: ["Template:Foo", "Template:Bar"].map(t => mw.Title.newFromText(t)),
			discussionPageName: "Wikipedia:Templates for discussion/2020 March 18",
			sectionHeader: "Foo and bar",
			sectionNumber: 1,
			firstCommentDate: new Date("2020-03-18T12:22Z"),
			isRelisted: false,
			userIsSysop: true
		});	
		mw.Title.exist.set(discussion.pages.map(t => t.getPrefixedDb()), true);
		discussion.nominationDate = discussion.firstCommentDate;
		result = new Result({
			discussion,
			type: "close",
			userIsSysop: true
		});
		options = new Options({
			result,
			venue: discussion.venue,
			userIsSysop: true
		});
		result.singleModeResult.setSelectedResultName("merge");
		result.singleModeResult.setTargetPageName("Template:Qux");
		options.getItems()[0].setSelectedActionName("mergeAndUpdate");
		model = new TaskItem({
			taskName: "foo",
			relaventPageNames: discussion.pagesNames,
			discussion,
			result,
			options
		});
		task = new AddOldXfd(model, widgets);
		summary = "[[Wikipedia:Templates for discussion/2020 March 18#Foo and bar]] closed as merge";
	});
	it("beforeEach is ok", function() {
		assert.ok(true);
	});
	it("makes old xfd wikitext", function() {
		assert.deepStrictEqual(
			task.makeOldxfdWikitext(),
			"{{Old TfD|date= 18 March 2020 |result=merge |disc=Foo and bar}}\n"
		);
	});
	it("makes new wikitext (no page content)", function() {
		assert.deepStrictEqual(
			task.makeNewWikitext("", "Template talk:Foo"),
			task.makeOldxfdWikitext()
		);
	});
	it("makes new wikitext (no banners)", function() {
		assert.deepStrictEqual(
			task.makeNewWikitext("Lorem ipsum", "Template talk:Foo"),
			task.makeOldxfdWikitext() + "Lorem ipsum"
		);
	});
	it("makes new wikitext (1 old TFD banner)", function() {
		const wikitext = "{{Old TfD|date=2019 June 18|result=keep}}";
		const page1 = "{{subst:#ifexist:Wikipedia:Templates for deletion/Log/2019 June 18"+
				"|Wikipedia:Templates for deletion/Log/2019 June 18#Template:Foo"+
				"|Wikipedia:Templates for discussion/Log/2019 June 18#Template:Foo}}";
		assert.strictEqual(
			task.makeNewWikitext(wikitext, "Template talk:Foo"),
			"{{Old XfD multi |date1=18 June 2019 |result1='''Keep''' |page1=" +page1 +
				" |date2=18 March 2020 |result2='''Merge''' |page2=Wikipedia:Templates for discussion/2020 March 18#Foo and bar}}\n"
		);
	});
	it("makes new wikitext (1 old TFD banner and other content)", function() {
		const wikitext = "{{Old TfD|date=2019 June 18|result=keep}}\nLoremipsum";
		const page1 = "{{subst:#ifexist:Wikipedia:Templates for deletion/Log/2019 June 18"+
				"|Wikipedia:Templates for deletion/Log/2019 June 18#Template:Foo"+
				"|Wikipedia:Templates for discussion/Log/2019 June 18#Template:Foo}}";
		assert.strictEqual(
			task.makeNewWikitext(wikitext, "Template talk:Foo"),
			"{{Old XfD multi |date1=18 June 2019 |result1='''Keep''' |page1=" +page1 +
				" |date2=18 March 2020 |result2='''Merge''' |page2=Wikipedia:Templates for discussion/2020 March 18#Foo and bar}}\nLoremipsum"
		);
	});
	it("makes new wikitext (Old Afd multi)", function() {
		const wikitext = "{{Old AfD multi |date1=2010 February 26 |result1='''Redirect to [[Template:Abbr]]''' |link1={{canonicalurl:Wikipedia:Templates for discussion/Log/2010 February 26#Template:Tooltip}}}}";	
		assert.strictEqual(
			task.makeNewWikitext(wikitext, "Template talk:Foo"),
			"{{Old XfD multi |date1=2010 February 26 |result1='''Redirect to [[Template:Abbr]]''' |link1={{canonicalurl:Wikipedia:Templates for discussion/Log/2010 February 26#Template:Tooltip}}"+
				" |date2=18 March 2020 |result2='''Merge''' |page2=Wikipedia:Templates for discussion/2020 March 18#Foo and bar}}"
		);
	});
	it("makes new wikitext (Old Afd multi and old TFD banner)", function() {
		const wikitext = "{{Old AfD multi |date1=2010 February 26 |result1='''Redirect to [[Template:Abbr]]''' |link1={{canonicalurl:Wikipedia:Templates for discussion/Log/2010 February 26#Template:Tooltip}}}}\n{{Old TfD|date=2019 June 18|result=keep}}\nLoremipsum";
		const page2 = "{{subst:#ifexist:Wikipedia:Templates for deletion/Log/2019 June 18"+
			"|Wikipedia:Templates for deletion/Log/2019 June 18#Template:Foo"+
			"|Wikipedia:Templates for discussion/Log/2019 June 18#Template:Foo}}";
		assert.strictEqual(
			task.makeNewWikitext(wikitext, "Template talk:Foo"),
			"{{Old XfD multi |date1=2010 February 26 |result1='''Redirect to [[Template:Abbr]]''' |link1={{canonicalurl:Wikipedia:Templates for discussion/Log/2010 February 26#Template:Tooltip}}"+
				" |date2=18 June 2019 |result2='''Keep''' |page2=" + page2 +
				" |date3=18 March 2020 |result3='''Merge''' |page3=Wikipedia:Templates for discussion/2020 March 18#Foo and bar}}\nLoremipsum"
		);
	});
	[
		"Old XfD multi", "Old xfd", "Old AfD multi", "Oldafdmulti", "Old TfD multi", "Oldtfdmulti",
		"Old MfD multi", "Oldmfdmulti", "Old RfD multi", "Oldrfdmulti", "Oldcfdmulti"
	].forEach(templateName => {
		it(`adds to an existing {{${templateName}}} without losing its history`, function() {
			const params = " |date1=1 June 2010 |result1='''Keep''' |page1=Page A |date2=1 June 2015 |result2='''No consensus''' |page2=Page B";
			assert.strictEqual(
				task.makeNewWikitext(`{{${templateName}${params}}}\nLoremipsum`, "Template talk:Foo"),
				`{{Old XfD multi${params} |date3=18 March 2020 |result3='''Merge''' |page3=Wikipedia:Templates for discussion/2020 March 18#Foo and bar}}\nLoremipsum`
			);
		});
	});
	it("transforms a page with content", function() {
		const transformed = task.transform({
			title: "Template talk:Foo",
			content: "Lorem ipsum"
		});
		if ( transformed.then ) {
			transformed.always(console.log);
			throw new Error("Transformation resulted in a promise");
		}
		assert.deepStrictEqual(transformed, {
			section: "0",
			summary: "Old TFD: "+summary,
			text: task.makeNewWikitext("Lorem ipsum", "Template talk:Foo"),
			redirect: false,
		});
	});
	it("transforms a page without content", function() {
		const transformed = task.transform({
			title: "Template talk:Foo",
			missing: true
		});
		if ( transformed.then ) {
			transformed.always(console.log);
			throw new Error("Transformation resulted in a promise");
		}
		assert.deepStrictEqual(transformed, {
			section: "0",
			summary: "Old TFD: "+summary,
			text: task.makeNewWikitext("", "Template talk:Foo"),
			redirect: false,
		});
	});
	it("keeps dollar signs in the section header", function() {
		discussion.sectionHeader = "A$$AP";
		assert.strictEqual(
			task.makeOldxfdWikitext(),
			"{{Old TfD|date= 18 March 2020 |result=merge |disc=A$$AP}}\n"
		);
	});
	it("keeps dollar signs in an existing banner", function() {
		const wikitext = "{{Old XfD multi |date1=18 June 2019 |result1='''Keep''' |page1=A$$AP}}";
		assert.strictEqual(
			task.makeNewWikitext(wikitext, "Template talk:Foo"),
			"{{Old XfD multi |date1=18 June 2019 |result1='''Keep''' |page1=A$$AP"+
				" |date2=18 March 2020 |result2='''Merge''' |page2=Wikipedia:Templates for discussion/2020 March 18#Foo and bar}}"
		);
	});
});

describe("AddOldXfd (AfD)", function() {
	let discussion, result, options, model, task;
	beforeEach(function() {
		discussion = new Discussion({
			id: "id",
			venue: Venue.Afd(),
			pages: ["Foo"].map(t => mw.Title.newFromText(t)),
			discussionPageName: "Wikipedia:Articles for deletion/Foo",
			sectionHeader: "Foo",
			sectionNumber: 1,
			firstCommentDate: new Date("2020-03-18T12:22Z"),
			isRelisted: false,
			userIsSysop: true
		});
		mw.Title.exist.set(discussion.pages.map(t => t.getPrefixedDb()), true);
		discussion.nominationDate = discussion.firstCommentDate;
		result = new Result({
			discussion,
			type: "close",
			userIsSysop: true
		});
		options = new Options({
			result,
			venue: discussion.venue,
			userIsSysop: true
		});
		result.singleModeResult.setSelectedResultName("merge");
		result.singleModeResult.setTargetPageName("Qux");
		options.getItems()[0].setSelectedActionName("mergeAndUpdate");
		model = new TaskItem({
			taskName: "foo",
			relaventPageNames: discussion.pagesNames,
			discussion,
			result,
			options
		});
		task = new AddOldXfd(model, widgets);
	});
	it("uses a lowercase result for a single discussion", function() {
		assert.strictEqual(
			task.makeNewWikitext("Lorem ipsum", "Talk:Foo"),
			"{{Old XfD multi |date=18 March 2020 |result='''merge''' |page=Foo}}\nLorem ipsum"
		);
	});
	it("capitalises an existing single lowercase result when adding a second discussion", function() {
		const wikitext = "{{Old AfD multi |date=18 March 2020 |result='''merge''' |page=Foo}}\nLorem ipsum";
		assert.strictEqual(
			task.makeNewWikitext(wikitext, "Talk:Foo"),
			"{{Old XfD multi |date=18 March 2020 |result='''Merge''' |page=Foo"+
				" |date2=18 March 2020 |result2='''Merge''' |page2=Foo}}\nLorem ipsum"
		);
	});
	it("gives consistent capitalisation after closing the same discussion twice", function() {
		const once = task.makeNewWikitext("Lorem ipsum", "Talk:Foo");
		const twice = task.makeNewWikitext(once, "Talk:Foo");
		assert.ok(!/result\d*='''merge'''/.test(twice), twice);
		assert.strictEqual((twice.match(/'''Merge'''/g) || []).length, 2, twice);
	});
	it("capitalises all existing lowercase results in a multi-discussion template", function() {
		const wikitext = "{{Old AfD multi |date1=1 June 2010 |result1='''keep''' |page1=Foo"+
			" |date2=1 June 2015 |result2=no consensus |page2=Foo (2nd nomination)}}";
		assert.strictEqual(
			task.makeNewWikitext(wikitext, "Talk:Foo"),
			"{{Old XfD multi |date1=1 June 2010 |result1='''Keep''' |page1=Foo"+
				" |date2=1 June 2015 |result2=No consensus |page2=Foo (2nd nomination)"+
				" |date3=18 March 2020 |result3='''Merge''' |page3=Foo}}"
		);
	});
	it("does not change other parameters of an existing template", function() {
		const wikitext = "{{Old AfD multi |date=1 June 2010 |result='''keep''' |page=foo bar |caption=lowercase caption}}";
		assert.strictEqual(
			task.makeNewWikitext(wikitext, "Talk:Foo"),
			"{{Old XfD multi |date=1 June 2010 |result='''Keep''' |page=foo bar |caption=lowercase caption"+
				" |date2=18 March 2020 |result2='''Merge''' |page2=Foo}}"
		);
	});
});

describe("uppercaseFirstLetter", function() {
	it("uppercases plain text", function() {
		assert.strictEqual(uppercaseFirstLetter("merge"), "Merge");
	});
	it("skips bold markup", function() {
		assert.strictEqual(uppercaseFirstLetter("'''merge'''"), "'''Merge'''");
	});
	it("skips leading whitespace and italic markup", function() {
		assert.strictEqual(uppercaseFirstLetter("  ''no consensus''"), "  ''No consensus''");
	});
	it("leaves already-capitalised and empty text unchanged", function() {
		assert.strictEqual(uppercaseFirstLetter("'''Keep'''"), "'''Keep'''");
		assert.strictEqual(uppercaseFirstLetter(""), "");
	});
});
