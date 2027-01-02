/* eslint-env node, mocha */
import assert from "assert";
import Venue from "../xfdcloser-src/Venue";

describe("Venue.updateNomTemplateAfterRelist", function() {
	it("keeps dollar signs in the section header", function() {
		const updatedWikitext = Venue.Rfd().updateNomTemplateAfterRelist("{{{{{|safesubst:}}}#invoke:RfD|||month=March}}", "2020 March 25", "A$$AP");
		assert.strictEqual(updatedWikitext, "{{{{{|safesubst:}}}#invoke:RfD||2=A$$AP|month=March}}");
	});
});

describe("Venue.isSingleDiscussionPage", function() {
	it("is true for AFD and MFD subpages", function() {
		assert.strictEqual(Venue.Afd().isSingleDiscussionPage("Wikipedia:Articles for deletion/Foo"), true);
		assert.strictEqual(Venue.Mfd().isSingleDiscussionPage("Wikipedia:Miscellany for deletion/User:Foo/Bar"), true);
	});
	it("is false for pages that list discussions", function() {
		assert.strictEqual(Venue.Afd().isSingleDiscussionPage("Wikipedia:Articles for deletion/Log/2027 January 1"), false);
		assert.strictEqual(Venue.Mfd().isSingleDiscussionPage("Wikipedia:Miscellany for deletion"), false);
		assert.strictEqual(Venue.Tfd().isSingleDiscussionPage("Wikipedia:Templates for discussion/Log/2027 January 1"), false);
		assert.strictEqual(Venue.Cfd().isSingleDiscussionPage("Wikipedia:Categories for discussion/Log/2027 January 1"), false);
	});
});
