/* eslint-env node, mocha */
import assert from "assert";
import Venue from "../xfdcloser-src/Venue";

describe("Venue.updateNomTemplateAfterRelist", function() {
	it("keeps dollar signs in the section header", function() {
		const updatedWikitext = Venue.Rfd().updateNomTemplateAfterRelist("{{{{{|safesubst:}}}#invoke:RfD|||month=March}}", "2020 March 25", "A$$AP");
		assert.strictEqual(updatedWikitext, "{{{{{|safesubst:}}}#invoke:RfD||2=A$$AP|month=March}}");
	});
});
