/* eslint-env node, mocha */
import assert from "assert";
import { $ } from "../globals";
import { isInsideClosedDiscussionBox } from "../xfdcloser-src/util";

describe("isInsideClosedDiscussionBox", function() {
	const heading = "<div class='mw-heading mw-heading3'><h3>Foo</h3></div>";
	const closedBox = contents => `<div class="boilerplate afd vfd xfd-closed archived mw-archivedtalk">${contents}</div>`;
	const section = contents => `<section>${contents}</section>`;
	const isClosed = html => isInsideClosedDiscussionBox($("<div>").html(html).find(".mw-heading").last());

	it("detects a closed discussion (legacy parser)", function() {
		assert.strictEqual(isClosed(closedBox(heading)), true);
	});
	it("detects a closed discussion (Parsoid)", function() {
		assert.strictEqual(isClosed(section(closedBox(section(heading)))), true);
	});
	it("does not detect an open discussion (legacy parser)", function() {
		assert.strictEqual(isClosed(heading), false);
	});
	it("does not detect an open discussion (Parsoid)", function() {
		assert.strictEqual(isClosed(section(heading)), false);
	});
	it("does not detect an open discussion that follows a closed one", function() {
		assert.strictEqual(isClosed(section(closedBox(section(heading))) + section(heading)), false);
	});
	it("does not detect an open discussion in a collapsed table that also has a closed one", function() {
		const table = `<table class="mw-collapsible xfd-closed"><tbody><tr><td>${closedBox(heading)}${heading}</td></tr></tbody></table>`;
		assert.strictEqual(isClosed(table), false);
	});
});
