/* eslint-env node, mocha */
import assert from "assert";
import stripMergeTemplates from "../xfdcloser-src/stripMergeTemplates";

const fixtures = require("./fixtures/stripMergeTemplates.json");

describe("stripMergeTemplates", function() {
	for (const [testName, testCase] of Object.entries(fixtures)) {
		it(testName, function() {
			const { oldWikicode, sourcePage, nominationName, expectedWikicode } = testCase;
			assert.strictEqual(
				stripMergeTemplates(oldWikicode, sourcePage, nominationName),
				expectedWikicode
			);
		});

	}
});
