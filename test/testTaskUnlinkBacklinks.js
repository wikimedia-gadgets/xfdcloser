/* eslint-env node, mocha */
import assert from "assert";
import { $ } from "../globals";
import UnlinkBacklinks from "../xfdcloser-src/Controllers/Tasks/UnlinkBacklinks";

describe("UnlinkBacklinks.getChildItems", function() {
	it("gets child items at any depth, and stops at the next sibling", function() {
		const followingWikitext = `** [[Line dance|Line]]
*** [[Country line dance|Country]]
*# Numbered
*: Indented
* [[Solo dance|Solo]]
** [[Tap dance|Tap]]`;
		const expected = `** [[Line dance|Line]]
*** [[Country line dance|Country]]
*# Numbered
*: Indented`;
		assert.strictEqual(UnlinkBacklinks.getChildItems("* Group", followingWikitext), expected);
	});
	it("removes review markers from child items", function() {
		const followingWikitext = "{{subst:void}}** {{subst:^|<strong>}}Line{{subst:^|</strong>}}";
		const expected = "** {{subst:^|<strong>}}Line{{subst:^|</strong>}}";
		assert.strictEqual(UnlinkBacklinks.getChildItems("* Group", followingWikitext), expected);
	});
	it("returns an empty string if there are no child items", function() {
		assert.strictEqual(UnlinkBacklinks.getChildItems("** Line", "** [[Round dance|Round]]\n* [[Solo dance|Solo]]"), "");
		assert.strictEqual(UnlinkBacklinks.getChildItems("* Group", ""), "");
	});
});

describe("UnlinkBacklinks.processListItems", function() {
	const warning = "This item has sub-items.";
	let task, messages;
	beforeEach(function() {
		messages = [];
		task = Object.create(UnlinkBacklinks.prototype);
		task.model = { aborted: false };
		task.queueMultiButtonConfirm = ({ message }) => {
			messages.push(message);
			return $.Deferred().resolve("keep").promise();
		};
	});
	it("shows child items and a warning when reviewing a parent item", function() {
		const wikitext = `{{subst:void}}* Group
** [[Line dance|Line]]
* [[Solo dance|Solo]]`;
		const expected = `* Group
** [[Line dance|Line]]
* [[Solo dance|Solo]]`;
		return task.processListItems("Template:Dance", wikitext).then(updatedWikitext => {
			assert.strictEqual(updatedWikitext, expected);
			assert.strictEqual(messages.length, 1);
			assert.ok(messages[0].includes("<pre>* Group\n** [[Line dance|Line]]</pre>"));
			assert.ok(messages[0].includes(warning));
		});
	});
	it("doesn't show a warning when reviewing an item without child items", function() {
		const wikitext = `{{subst:void}}* Group
* [[Solo dance|Solo]]`;
		return task.processListItems("Template:Dance", wikitext).then(() => {
			assert.ok(messages[0].includes("<pre>* Group</pre>"));
			assert.ok(!messages[0].includes(warning));
		});
	});
});
