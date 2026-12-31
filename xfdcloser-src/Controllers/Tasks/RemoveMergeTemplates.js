import TaskItemController from "../TaskItemController";
import { $, mw } from "../../../globals";
import { rejection, uniqueArray } from "../../util";
// <nowiki>

export default class RemoveMergeTemplates extends TaskItemController {
	constructor(model, widgets) {
		super(model, widgets);
		this.model.setName("Removing merge templates");
	}

	/**
	 * AFD only: Remove merge templates from target pages (for merge and redirect outcomes), and remove merge templates from AFD backlinks to the nomination page (for all outcomes).
	 */
	doTask() {
		return this.getPagesToCheck().then(result => this.makeEdits(result));
	}

	getPagesToCheck() {
		// Each outcome may have a selected action, such as redirecting pages or "No automated actions".
		// Exclude page results whose outcome has no action or has "No automated actions" selected.
		const enabledPageResults = this.model.getPageResults().filter(pageResult => {
			const action = this.model.options.getOptionValues(pageResult.selectedResultName)?.action;
			return action && action !== "noActions";
		});
		if ( !enabledPageResults.length ) {
			return $.Deferred().resolve(null).promise();
		}

		// Get target pages
		const { targetPages, sourcePages } = this.getTargetPages(enabledPageResults);
		const backlinkSourcePages = enabledPageResults.map(pageResult =>
			this.model.discussion.redirects.resolveOne(pageResult.pageName)
		);
		this.model.setDoing();

		// Get backlink pages. Return the combined page list and source metadata.
		const excludedPages = this.getPagesBeingDeletedOrRedirected();
		return this.getBacklinkPages().then(backlinkPages => ({
			pages: uniqueArray([...targetPages, ...backlinkPages]).filter(page => !excludedPages.has(page)),
			backlinkTitles: new Set(backlinkPages),
			sourcePages,
			backlinkSourcePages
		}));
	}

	/**
	 * Pages that are deleted or turned into redirects by this close. Editing them is pointless, and risks recreating a deleted page or overwriting a fresh redirect. Redirect targets are not included.
	 * @returns {Set<String>} normalized page titles
	 */
	getPagesBeingDeletedOrRedirected() {
		const excluded = new Set();
		for (const pageResult of this.model.result.getResultsByPage()) {
			const action = this.model.options.getOptionValues(pageResult.selectedResultName)?.action;
			if ( action !== "deletePages" && action !== "redirectAndUpdate" ) continue;
			const names = [pageResult.pageName, this.model.discussion.redirects.resolveOne(pageResult.pageName)];
			for (const name of names) {
				excluded.add(mw.Title.newFromText(name).getPrefixedText());
			}
		}
		return excluded;
	}

	/**
	 * Get target pages only for merge and redirect outcomes. Only for AFDs (although this is checked in a different class). It's possible to have more than one target page, so handle that.
	 */
	getTargetPages(enabledPageResults) {
		const pageResults = enabledPageResults.filter(pageResult => {
			const action = this.model.options.getOptionValues(pageResult.selectedResultName).action;
			return (pageResult.selectedResultName === "merge" && action === "mergeAndUpdate") ||
				(pageResult.selectedResultName === "redirect" && action === "redirectAndUpdate");
		});
		const sourcePages = pageResults.map(pageResult =>
			this.model.discussion.redirects.resolveOne(pageResult.pageName)
		);
		const targetPages = uniqueArray(pageResults.map(pageResult =>
			mw.Title.newFromText(pageResult.getFormattedTarget({raw: true})).getPrefixedText()
		));
		return { targetPages, sourcePages };
	}

	/**
	 * Get backlink pages only for AFDs (although this is checked in a different class). Normalize titles and follow continuation until all backlinks have been fetched.
	 */
	getBacklinkPages() {
		return this.api.queryWithContinue({
			list: "backlinks",
			bltitle: this.model.discussion.discussionPageName,
			// Mainspace and draftspace
			blnamespace: "0|118",
			bllimit: "max"
		}).then(
			result => result.backlinks.map(page => mw.Title.newFromText(page.title).getPrefixedText()),
			(code, error) => {
				this.model.addError(`${code || "unknown"} error: Could not read backlinks to the discussion`);
				this.logError(code, error);
				return rejection(code, error);
			}
		);
	}

	makeEdits(result) {
		if ( !result ) {
			this.model.setTotalSteps(1);
			this.model.trackStep("skipped");
			return;
		}
		if ( this.model.aborted ) return rejection("aborted");
		const { pages, backlinkTitles, sourcePages, backlinkSourcePages } = result;
		if ( !pages.length ) {
			this.model.setTotalSteps(1);
			this.model.trackStep("skipped");
			return;
		}
		this.model.setTotalSteps(pages.length);
		const transform = page => {
			if ( this.model.aborted ) return rejection("aborted");
			if ( page.missing ) return rejection("skippedMissingPage");
			const revision = page.revisions && page.revisions[0];
			if ( !revision || !Number.isSafeInteger(revision.revid) || revision.revid <= 0 ) {
				return rejection("missingBaseRevision");
			}
			if ( typeof page.content !== "string" ) return rejection("missingBaseContent");

			const sourcesToCheck = backlinkTitles.has(page.title) ? backlinkSourcePages : sourcePages;
			let text = page.content;
			for (const sourcePage of sourcesToCheck) {
				text = this.removeMergeTemplatesFromWikicode(
					text,
					sourcePage,
					this.model.discussion.discussionPageName
				);
			}
			if ( text === page.content ) return rejection("skippedNoneFound");
			return {
				text,
				summary: this.model.getEditSummary({prefix: "Removing merge template(s) because"}),
				baserevid: revision.revid,
				nocreate: 1
			};
		};
		let edits = $.Deferred().resolve().promise();
		for (const pageName of pages) {
			edits = edits.then(() => {
				if ( this.model.aborted ) return rejection("aborted");
				// Don't batch fetch wikitext here. Fetch wikitext individually for each page in the loop. While it is tempting to batch this for speed reasons, it caused RemoveMergeTemplates to undo some XFDcloser edits in previous steps, such as recreating deleted pages and undoing freshly placed redirects.
				return this.api.editWithRetry(
					pageName,
					{rvprop: "ids|content|timestamp"},
					transform,
					() => this.model.trackStep(),
					(code, error, title) => {
						if ( code === "skippedNoneFound" || code === "skippedMissingPage" || code === "missingtitle" ) {
							this.model.trackStep("skipped");
						} else {
							this.handlePageError(code, error, title);
						}
					}
				).catch((errortype, code, error) => this.handleOverallError(errortype, code, error));
			});
		}
		return edits;
	}

	/**
	 * Look at every instance of {{Merge}}, {{merge from}}, {{Merge to}}, {{Article for deletion/dated}}, {{being merged to}}, {{being merged}}, {{being merged from}}, {{Merge portions from}}, or one of their aliases, and remove every one where the source page or the nomination is the value of any of its parameters.
	 *
	 * When removing {{Article for deletion/dated}} or one of its aliases, also remove the <!-- hidden comments --> around it.
	 */
	removeMergeTemplatesFromWikicode(oldWikicode, sourcePage, nominationName) {
		let newWikicode = oldWikicode;
		// {{Merge}}, {{merge from}}, {{Merge to}}, {{Article for deletion/dated}}, {{being merged to}}, {{being merged}}, {{being merged from}}, {{Merge portions from}}
		const mergeTemplates = [
			"Merge", /* aliases: */ "Mergedisputed", "Mergewith", "MergeDisputed", "MergeVfD", "Merge-disputed", "Merge disputed", "Merge-multiple", "Mergesplit", "MergeSplit", "Mergemulti", "Mergetomultiple-with", "Multimerge", "Proposed merge", "Merge with",

			"Merge from", /* aliases: */ "Merge-from", "Include", "Mergefrom-multiple", "Multiplemergefrom", "Mergefrommulti", "Mergefrommultiple", "Multimergefrom", "Mergefrom-category", "MergeFrom", "Mergefrom", "Merge from draft", "Merge from AfD",

			"Merge to", /* aliases: */ "Merge-to", "Mergeinto", "MergePartial", "MergetoCat", "Mergelist", "Mergeto-disputed", "Mergeto-multiple", "Multiplemergeinto", "Multiplemergeto", "Merge-multiple-to", "Merge into", "MergeTo", "Mergeto", "Merge to article", "Merge2", "Merge-into", "Merge discussion",

			"Being merged to", /* aliases: */ "Merging to", "Being Merge to", "Being merge to", "Merging into", "Merginginto", "Mergingto", "Merging-to", "Being merged into",

			"Being merged", /* aliases: */ "Merging", "Mergingsectionto",

			"Being merged from", /* aliases: */ "Merging from", "Mergingfrom", "Being Merge from", "Being merge from", "Merging-from",

			"Merge portions from", /* aliases: */ "Move section portions from", "Move portions from", "Merge section portions from",
		];
		const afdTemplates = [
			"Article for deletion/dated", /* aliases: */ "AfDM", "Afd/dated", "AfD/dated", "Afdm",
		];
		const allTemplates = mergeTemplates.concat(afdTemplates);
		
		// Process AFD templates first, since they have special comments around them that need to be removed as well
		// The AfD message may be wrapped in <noinclude></noinclude>. Remove those tags too, but only as a pair.
		const afdPattern = afdTemplates.map(t => t.replace(/ /g, "[_ ]")).join("|");
		const comment = "(?:(?!-->).)*-->";
		const afdMessage = `<!-- Please do not remove or change this AfD message until the discussion has been closed\\. -->\\s*{{(?:${afdPattern})(?:\\|[^}]*)?}}\\s*<!-- Once discussion is closed${comment}\\s*<!-- End of AfD message${comment}`;
		newWikicode = newWikicode.replace(
			new RegExp(`(?:<noinclude>${afdMessage}</noinclude>|${afdMessage})\\n`, "gis"),
			(match) => {
				if (this.mentionsPages(match, sourcePage, nominationName)) {
					return "";
				}
				return match;
			}
		);

		// Process all other templates
		const templatePatterns = allTemplates.map(t => t.replace(/ /g, "[_ ]")).join("|");
		const endOfTemplateName = "[\\s_]*(?:\\||}}|<!--)";
		const templateOpenRegex = new RegExp(`^{{(?:${templatePatterns})${endOfTemplateName}`, "i");
		let changed = true;
		while (changed) {
			changed = false;
			for (let i = 0; i < newWikicode.length - 1; i++) {
				if (newWikicode[i] === "{" && newWikicode[i + 1] === "{") {
					const fullTemplate = this.extractTemplateContent(newWikicode, i);
					
					if (fullTemplate && templateOpenRegex.test(fullTemplate)) {
						// Check if this template should be removed
						if (this.mentionsPages(fullTemplate, sourcePage, nominationName)) {
							const templateEnd = i + fullTemplate.length;
							
							// Check for preceding or trailing newline to also remove
							let removeStart = i;
							let removeEnd = templateEnd;
							if (i > 0 && newWikicode[i - 1] === "\n") {
								removeStart = i - 1;
							} else if (i === 0 && templateEnd < newWikicode.length && newWikicode[templateEnd] === "\n") {
								removeEnd = templateEnd + 1;
							}
							
							// Get characters around the removal point
							const charBefore = removeStart > 0 ? newWikicode[removeStart - 1] : "";
							const charAfter = removeEnd < newWikicode.length ? newWikicode[removeEnd] : "";
							
							// Remove the template
							newWikicode = newWikicode.slice(0, removeStart) + newWikicode.slice(removeEnd);
							
							// Add newline if needed to separate non-newline content
							if (charBefore && charAfter && charBefore !== "\n" && charAfter !== "\n") {
								newWikicode = newWikicode.slice(0, removeStart) + "\n" + newWikicode.slice(removeStart);
							}
							
							changed = true;
							break;
						}
					}
				}
			}
		}

		return newWikicode;
	}

	/**
	 * Check if any parameter value or link is the source page, its talk page, or the nomination. The whole page name has to match, so "Foo (film)" doesn't count as a mention of "Foo".
	 */
	mentionsPages(wikicode, sourcePage, nominationName) {
		const charactersNotAllowedInTitles = /[|[\]{}<>\n]/;
		const templateNamesAndSections = /(?:{{|#)[^|[\]{}<>\n]*/g;
		// These parameters contain the nomination's name without "Wikipedia:Articles for deletion/"
		const nominationParameters = ["afd", "page", "discuss", "discussion", "talk"];

		const source = this.normalizePageName(sourcePage);
		const nomination = this.normalizePageName(nominationName);
		const nominationSubpage = nomination.replace(/^wikipedia:articles for deletion\//, "");

		return wikicode.replace(templateNamesAndSections, "").split(charactersNotAllowedInTitles).some(part => {
			const [, parameterName, value] = part.match(/^(?:([^=]*)=)?(.*)$/s);
			const pageName = this.normalizePageName(value).replace(/^:/, "").replace(/^(?:wp|project):/, "wikipedia:");
			const isNominationParameter = parameterName !== undefined && nominationParameters.includes(this.normalizePageName(parameterName));
			return [source, `talk:${source}`, nomination].includes(pageName) ||
				(isNominationParameter && pageName === nominationSubpage);
		});
	}

	normalizePageName(str) {
		return str.replace(/[\s_]+/g, " ").trim().toLowerCase();
	}

	/** Function to extract template content between {{ and }} */
	extractTemplateContent(wikicode, startIndex) {
		let braceCount = 0;
		let i = startIndex;
		while (i < wikicode.length) {
			if (wikicode[i] === "{" && i + 1 < wikicode.length && wikicode[i + 1] === "{") {
				braceCount++;
				i += 2;
			} else if (wikicode[i] === "}" && i + 1 < wikicode.length && wikicode[i + 1] === "}") {
				braceCount--;
				i += 2;
				if (braceCount === 0) {
					return wikicode.slice(startIndex, i);
				}
			} else {
				i++;
			}
		}
		return null;
	}
}
// </nowiki>
