// <nowiki>

const mergeTemplates = [
	"Merge", /* aliases: */ "Mergedisputed", "Mergewith", "MergeDisputed", "MergeVfD", "Merge-disputed", "Merge disputed", "Merge-multiple", "Mergesplit", "MergeSplit", "Mergemulti", "Mergetomultiple-with", "Multimerge", "Proposed merge", "Merge with",

	"Merge from", /* aliases: */ "Merge-from", "Include", "Mergefrom-multiple", "Multiplemergefrom", "Mergefrommulti", "Mergefrommultiple", "Multimergefrom", "Mergefrom-category", "MergeFrom", "Mergefrom", "Merge from draft", "Merge from AfD",

	"Merge to", /* aliases: */ "Merge-to", "Mergeinto", "MergePartial", "MergetoCat", "Mergelist", "Mergeto-disputed", "Mergeto-multiple", "Multiplemergeinto", "Multiplemergeto", "Multiple-merge-to", "Merge into", "MergeTo", "Mergeto", "Merge to article", "Merge2", "Merge-into",

	"Being merged to", /* aliases: */ "Merging to", "Being Merge to", "Being merge to", "Merging into", "Merginginto", "Mergingto", "Merging-to",

	"Being merged", /* aliases: */ "Merging", "Mergingsectionto",

	"Being merged from", /* aliases: */ "Merging from", "Mergingfrom", "Being Merge from", "Being merge from", "Merging-from",

	"Merge portions from", /* aliases: */ "Move section portions from", "Move portions from", "Merge section portions from",
];
const afdTemplates = [
	"Article for deletion/dated", /* aliases: */ "AfDM", "Afd/dated", "AfD/dated", "Afdm",
];

function makeNamesPattern(templateNames) {
	return templateNames.map(name => name.replace(/ /g, "[_ ]")).join("|");
}

const templateStartRegex = new RegExp(`^{{(?:${makeNamesPattern([...mergeTemplates, ...afdTemplates])})`, "i");

const restOfComment = "(?:(?!-->).)*-->";
const afdMessagePattern = [
	"<!-- Please do not remove or change this AfD message until the discussion has been closed\\. -->",
	`{{(?:${makeNamesPattern(afdTemplates)})(?:\\|[^}]*)?}}`,
	`<!-- Once discussion is closed${restOfComment}`,
	`<!-- End of AfD message${restOfComment}`
].join("\\s*");
// The AfD message may be wrapped in <noinclude></noinclude>. Match those tags too, but only as a pair.
const afdMessageRegex = new RegExp(`(?:<noinclude>${afdMessagePattern}</noinclude>|${afdMessagePattern})\\n`, "gis");

function normalize(str) {
	return str.replace(/ /g, "_").toLowerCase();
}

function mentionsAny(wikicode, pageNames) {
	const normalizedWikicode = normalize(wikicode);
	return pageNames.some(pageName => normalizedWikicode.includes(normalize(pageName)));
}

/**
 * @param {String} wikicode
 * @param {Number} start Index of the template's opening braces
 * @returns {Number} Index just after the template's closing braces, or -1 if it isn't closed
 */
function findTemplateEnd(wikicode, start) {
	let depth = 0;
	let i = start;
	while ( i < wikicode.length ) {
		if ( wikicode.startsWith("{{", i) ) {
			depth++;
			i += 2;
		} else if ( wikicode.startsWith("}}", i) ) {
			depth--;
			i += 2;
			if ( depth === 0 ) return i;
		} else {
			i++;
		}
	}
	return -1;
}

/**
 * @returns {{start: Number, end: Number}|null} Position of the first merge or AfD template that mentions any of the pages
 */
function findTemplateMentioning(wikicode, pageNames) {
	for ( let start = wikicode.indexOf("{{"); start !== -1; start = wikicode.indexOf("{{", start + 1) ) {
		const end = findTemplateEnd(wikicode, start);
		if ( end === -1 ) continue;
		const template = wikicode.slice(start, end);
		if ( templateStartRegex.test(template) && mentionsAny(template, pageNames) ) {
			return { start, end };
		}
	}
	return null;
}

/**
 * Remove a template and the line break before it (or after it, if it's at the start of the page), without joining the lines around it.
 */
function removeTemplate(wikicode, { start, end }) {
	if ( wikicode[start - 1] === "\n" ) {
		start--;
	} else if ( start === 0 && wikicode[end] === "\n" ) {
		end++;
	}
	const before = wikicode.slice(0, start);
	const after = wikicode.slice(end);
	const wouldJoinLines = before && after && !before.endsWith("\n") && !after.startsWith("\n");
	return before + (wouldJoinLines ? "\n" : "") + after;
}

/**
 * Remove merge templates and {{Article for deletion/dated}}, including their aliases, if the source page or the nomination appears anywhere inside them. Parameter names aren't checked.
 *
 * The hidden comments around {{Article for deletion/dated}} are also removed.
 *
 * @param {String} wikicode
 * @param {String} sourcePage
 * @param {String} nominationName
 * @returns {String} updated wikicode
 */
export default function stripMergeTemplates(wikicode, sourcePage, nominationName) {
	const pageNames = [sourcePage, nominationName];

	// Must be done first, while the comments still have a template between them
	let newWikicode = wikicode.replace(afdMessageRegex, afdMessage => mentionsAny(afdMessage, pageNames) ? "" : afdMessage);

	let template;
	while ( (template = findTemplateMentioning(newWikicode, pageNames)) ) {
		newWikicode = removeTemplate(newWikicode, template);
	}
	return newWikicode;
}
// </nowiki>
