/* eslint-env node, mocha */
import assert from "assert";
import { $, mw } from "../globals";
import API from "../xfdcloser-src/api";
import AddMergeTemplates from "../xfdcloser-src/Controllers/Tasks/AddMergeTemplates";
import AddOldXfd from "../xfdcloser-src/Controllers/Tasks/AddOldXfd";
import MainWindowModel from "../xfdcloser-src/Models/MainWindowModel";
import Discussion from "../xfdcloser-src/Models/Discussion";
import { getRedirectReason } from "../xfdcloser-src/Models/RedirectList";
import Venue from "../xfdcloser-src/Venue";
import { dmyDateString } from "../xfdcloser-src/util";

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

describe("getRedirectReason", function() {
	[
		["#REDIRECT [[Sauce page]]\n\n{{R from merge}}", "merge"],
		["#REDIRECT [[Sauce page]]\n\n{{R from move}}", "move"],
		["#REDIRECT [[Sauce page]]\n\n{{Redirect category shell|\n{{R from move}}\n{{R from other capitalisation}}\n}}", "move"],
		["#REDIRECT [[Sauce page]]\n\n{{Redirect category shell|\n{{R from move}}\n{{R from merge}}\n}}", "merge"],
		["#REDIRECT [[Sauce page]]\n\n{{template:R_to_merge}}", "merge"],
		["#REDIRECT [[Sauce page]]\n\n{{r from page move}}", "move"],
		["#REDIRECT [[Sauce page]]\n\n{{R from alternative name}}", "unknown"],
		["#REDIRECT [[Sauce page]]\n\n<!-- {{R from move}} -->", "unknown"],
		["#REDIRECT [[Sauce page]]", "unknown"]
	].forEach(([wikitext, expected]) => {
		it(`is "${expected}" for ${JSON.stringify(wikitext)}`, function() {
			assert.strictEqual(getRedirectReason(wikitext), expected);
		});
	});
});

describe("Merging nominated pages that are redirects", function() {
	const originalGet = API.get;
	const today = dmyDateString(new Date());
	const summary = "[[Wikipedia:Articles for deletion/Source page]] closed as merge";
	const oldXfdSummary = "Old AFD: [[Wikipedia:Articles for deletion/Source page]] closed as merge";
	const oldXfdBanner = "{{Old XfD multi |date=18 March 2020 |result='''merge''' |page=Source page}}";
	const link = (title, text) => `<a href="/wiki/${title.replace(/ /g, "_")}" target="_blank">${text || title}</a>`;
	let wiki, model;

	// `wiki` is an object with page names as keys, and wikitext as values
	function mockGet(query) {
		const titles = [].concat(query.titles);
		const getRedirectTarget = title => (/^#REDIRECT \[\[(.*?)\]\]/.exec(wiki[title]) || [])[1];
		const redirects = titles.filter(title => query.redirects && getRedirectTarget(title)).map(title => ({ from: title, to: getRedirectTarget(title) }));
		const pages = titles.map(title => {
			const resolvedTitle = query.redirects && getRedirectTarget(title) || title;
			return {
				title: resolvedTitle,
				...(wiki[resolvedTitle] === undefined ? { missing: true } : { revisions: [{ slots: { main: { content: wiki[resolvedTitle] } } }] }),
				...(getRedirectTarget(resolvedTitle) ? { redirect: true } : {})
			};
		});
		return $.Deferred().resolve({ query: { redirects, pages } });
	}
	function makeModel(resultName, venue) {
		const discussion = new Discussion({
			id: "123",
			venue: venue || Venue.Afd(),
			pages: [mw.Title.newFromText("Source page")],
			discussionPageName: "Wikipedia:Articles for deletion/Source page",
			sectionHeader: "Source page",
			sectionNumber: "1",
			firstCommentDate: new Date("2020-03-18T12:22Z"),
			isOld: true,
			isRelisted: false
		});
		discussion.nominationDate = discussion.firstCommentDate;
		model = new MainWindowModel({ discussion, type: "close", userIsSysop: true });
		model.result.singleModeResult.setSelectedResultName(resultName);
		model.result.singleModeResult.setTargetPageName("Target page");
	}
	async function runTask(Task, taskName) {
		model.discussion.setRedirects(await model.sanityChecks.getRedirections({ setExistences: true }));
		const taskModel = model.taskList.makeItemsForClose().find(item => item.name === taskName);
		const task = new Task(taskModel, widgets);
		const edits = {};
		task.api = {
			editWithRetry: (titles, params, transform, onSuccess, onFail) => $.when(...titles.map(title => {
				const isRedirect = /^#REDIRECT/.test(wiki[title]);
				return $.when(transform({ title, redirect: isRedirect, content: wiki[title], revisions: [{ revid: 10 }] })).then(
					editParams => {
						edits[title] = editParams;
						onSuccess({ edit: { title } });
					},
					(code, error) => {
						onFail(code, error, title);
						return $.Deferred().resolve();
					}
				);
			}))
		};
		await task.doTask();
		return { edits, errors: taskModel.errors, warnings: taskModel.warnings };
	}
	async function tagArticles() {
		const { edits, errors, warnings } = await runTask(AddMergeTemplates, "AddMergeTemplates");
		delete edits["Target page"];
		delete edits["Talk:Target page"];
		return { edits, errors, warnings };
	}

	beforeEach(function() {
		API.get = mockGet;
		wiki = {
			"Source page": "Article",
			"Talk:Source page": "Discussion",
			"Target page": "Target article",
			"Talk:Target page": "Target discussion"
		};
		makeModel("merge");
	});
	afterEach(function() {
		API.get = originalGet;
	});

	it("tags the nominated page and its talk page if they aren't redirects", async function() {
		assert.deepStrictEqual(await tagArticles(), {
			edits: { "Source page": { text: `{{Afd-merge to|Target page|discussion=Source page|date=${today}}}\nArticle`, summary, baserevid: 10 } },
			errors: [],
			warnings: []
		});
		assert.deepStrictEqual(await runTask(AddOldXfd, "AddOldXfd"), {
			edits: { "Talk:Source page": { section: "0", summary: oldXfdSummary, text: `${oldXfdBanner}\nDiscussion`, redirect: false } },
			errors: [],
			warnings: []
		});
	});

	it("doesn't tag a page that has already been merged", async function() {
		wiki["Source page"] = "#REDIRECT [[Target page]]\n\n{{R from merge}}";
		assert.deepStrictEqual(await tagArticles(), {
			edits: {},
			errors: [`Nominated page ${link("Source page")} is currently a redirect tagged with {{${link("Template:R from merge", "R from merge")}}}. Has the article already been merged?`],
			warnings: []
		});
	});

	it("only tags the target's talk page if the nominated page has already been merged", async function() {
		wiki["Source page"] = "#REDIRECT [[Target page]]\n\n{{R from merge}}";
		const { edits } = await runTask(AddMergeTemplates, "AddMergeTemplates");
		assert.deepStrictEqual(edits, {
			"Talk:Target page": { prependtext: `{{Afd-merge from|Source page|discussion=Source page|date=${today}}}\n`, summary }
		});
	});

	it("only lists the pages that haven't been merged yet in the target's {{Being merged from}} templates", async function() {
		wiki["Source page"] = "#REDIRECT [[Target page]]\n\n{{R from merge}}";
		wiki["Other page"] = "Other article";
		model.discussion.pages.push(mw.Title.newFromText("Other page"));
		mw.Title.exist.set("Other_page", true);
		const { edits } = await runTask(AddMergeTemplates, "AddMergeTemplates");
		assert.deepStrictEqual(edits["Target page"], {
			prependtext: "{{Being merged from|Other page|discussion=Source page|date={{subst:CURRENTMONTHNAME}} {{subst:CURRENTYEAR}}}}\n",
			summary
		});
		assert.deepStrictEqual(edits["Talk:Target page"], {
			prependtext: `{{Afd-merge from|Source page|discussion=Source page|date=${today}}}\n{{Afd-merge from|Other page|discussion=Source page|date=${today}}}\n`,
			summary
		});
	});

	it("tags the target of a moved page and of a redirect with neither template", async function() {
		wiki["Sauce page"] = "Article";
		const getTargetEdit = async () => (await runTask(AddMergeTemplates, "AddMergeTemplates")).edits["Target page"];
		wiki["Source page"] = "#REDIRECT [[Sauce page]]\n\n{{R from move}}";
		assert.deepStrictEqual(await getTargetEdit(), {
			prependtext: "{{Being merged from|Sauce page|discussion=Source page|date={{subst:CURRENTMONTHNAME}} {{subst:CURRENTYEAR}}}}\n",
			summary
		});
		wiki["Source page"] = "#REDIRECT [[Sauce page]]";
		assert.deepStrictEqual(await getTargetEdit(), {
			prependtext: "{{Being merged from|Source page|discussion=Source page|date={{subst:CURRENTMONTHNAME}} {{subst:CURRENTYEAR}}}}\n",
			summary
		});
	});

	it("tags the new title of a moved page", async function() {
		wiki["Source page"] = "#REDIRECT [[Sauce page]]\n\n{{R from move}}";
		wiki["Sauce page"] = "Article";
		assert.deepStrictEqual(await tagArticles(), {
			edits: { "Sauce page": { text: `{{Afd-merge to|Target page|discussion=Source page|date=${today}}}\nArticle`, summary, baserevid: 10 } },
			errors: [],
			warnings: [`Nominated page ${link("Source page")} is currently a redirect tagged with {{${link("Template:R from move", "R from move")}}}, so the article has likely been renamed during the discussion. The template has been placed at the new title.`]
		});
	});

	it("tags the redirect itself if it has neither template", async function() {
		wiki["Source page"] = "#REDIRECT [[Sauce page]]";
		wiki["Sauce page"] = "Article";
		assert.deepStrictEqual(await tagArticles(), {
			edits: { "Source page": { text: `{{Afd-merge to|Target page|discussion=Source page|date=${today}}}\n#REDIRECT [[Sauce page]]`, summary, baserevid: 10 } },
			errors: [],
			warnings: [`Nominated article ${link("Source page")} has been tagged, but it is currently a redirect.`]
		});
	});

	it("doesn't say that a moved page was tagged if only its nomination template was removed", async function() {
		wiki["Source page"] = "#REDIRECT [[Target page]]\n\n{{R from move}}";
		wiki["Target page"] = "{{Article for deletion/dated|page=Source page}}\nArticle";
		wiki["Other page"] = "Other article";
		model.discussion.pages.push(mw.Title.newFromText("Other page"));
		mw.Title.exist.set("Other_page", true);
		const { warnings } = await tagArticles();
		assert.deepStrictEqual(warnings, []);
	});

	it("tags the new talk page of a moved page", async function() {
		wiki["Source page"] = "#REDIRECT [[Sauce page]]\n\n{{R from move}}";
		wiki["Talk:Source page"] = "#REDIRECT [[Talk:Sauce page]]\n\n{{R from move}}";
		wiki["Sauce page"] = "Article";
		wiki["Talk:Sauce page"] = "Discussion";
		assert.deepStrictEqual(await runTask(AddOldXfd, "AddOldXfd"), {
			edits: { "Talk:Sauce page": { section: "0", summary: oldXfdSummary, text: `${oldXfdBanner}\nDiscussion`, redirect: false } },
			errors: [],
			warnings: [`The ${link("Talk:Source page", "talk page of the nominated article")} is currently a redirect. The template has been placed at the talk page of the renamed article.`]
		});
	});

	it("tags the talk page of a moved page's new title if the old talk page isn't a redirect", async function() {
		wiki["Source page"] = "#REDIRECT [[Sauce page]]\n\n{{R from move}}";
		wiki["Sauce page"] = "Article";
		wiki["Talk:Sauce page"] = "New discussion";
		assert.deepStrictEqual(await runTask(AddOldXfd, "AddOldXfd"), {
			edits: { "Talk:Sauce page": { section: "0", summary: oldXfdSummary, text: `${oldXfdBanner}\nNew discussion`, redirect: false } },
			errors: [],
			warnings: []
		});
	});

	[
		["isn't a redirect", "Article"],
		["has already been merged", "#REDIRECT [[Target page]]\n\n{{R from merge}}"],
		["is a redirect with neither template", "#REDIRECT [[Sauce page]]"]
	].forEach(([description, sourceWikitext]) => {
		it(`doesn't tag a talk page that is a redirect if the nominated page ${description}`, async function() {
			wiki["Source page"] = sourceWikitext;
			wiki["Talk:Source page"] = "#REDIRECT [[Talk:Sauce page]]";
			assert.deepStrictEqual(await runTask(AddOldXfd, "AddOldXfd"), {
				edits: {},
				errors: [],
				warnings: [`The ${link("Talk:Source page", "talk page of the nominated article")} is currently a redirect, so the {{Old XfD multi}} template has not been placed.`]
			});
		});
	});

	it("still uses the target of every redirect for other results", async function() {
		makeModel("keep");
		wiki["Source page"] = "#REDIRECT [[Sauce page]]";
		assert.deepStrictEqual(await model.sanityChecks.getRedirections(), [{ from: "Source page", to: "Sauce page" }]);
	});

	it("still uses the target of every redirect at other venues", async function() {
		makeModel("merge", Venue.Mfd());
		wiki["Source page"] = "#REDIRECT [[Sauce page]]";
		assert.deepStrictEqual(await model.sanityChecks.getRedirections(), [{ from: "Source page", to: "Sauce page" }]);
	});
});
