#!/usr/bin/env node
/**
 * Convert legacy Yandex Wiki page markup into the Yandex Flavored Markdown
 * accepted by the new editor (`wysiwyg`). Only markup is changed; wording is
 * kept verbatim.
 *
 * Supported legacy constructs:
 *   ===Heading===            -> ## Heading (number of '=' minus one is the level)
 *   {{toc}}                  -> {% toc page="/<target-slug>" from="h1" to="h6" %}
 *   file:picture.png         -> ![](/<target-slug>/.files/picture.png)
 *   !!(red)TEXT!!            -> {red}(TEXT)
 *   **//TEXT//**             -> **_TEXT_**
 *   ((user@example.com Name)) -> [Name](mailto:user@example.com)
 *
 * Tables (`#|` ... `|#`) already use syntax shared with the new editor and are
 * copied as-is. Anything legacy-looking that is not handled makes the script
 * fail instead of silently leaving broken markup on the new page.
 *
 * Usage:
 *   node convert-legacy-wiki.mjs <source.md> <converted.md> <target-slug>
 */
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

/** CLI synopsis shown by `--help` and on argument errors. */
export const USAGE = 'Usage: node convert-legacy-wiki.mjs <source.md> <converted.md> <target-slug>';

const IMAGE_FILE = /\.(?:png|jpe?g|gif|webp|svg|bmp)$/i;

/**
 * Validate and normalize the slug of the page being created.
 * The slug is embedded into YFM directives, so whitespace, quotes and URL
 * delimiters are rejected; outer slashes are optional.
 * @param {unknown} value raw target slug
 * @returns {string} normalized slug without outer slashes
 */
function normalizeTargetSlug(value) {
  if (typeof value !== 'string') throw new TypeError('target slug must be a string');
  const slug = value.trim().replace(/^\/+|\/+$/g, '');
  if (slug.length === 0) throw new Error('target slug must not be empty');
  if (/[\s"'<>?#\\]/.test(slug)) throw new Error(`Unexpected target slug: ${value}`);
  return slug;
}

/**
 * Convert one page body.
 * @param {string} source raw legacy markup
 * @param {string} targetSlug slug of the page being created
 * @returns {{content: string, counters: Record<string, number>, targetSlug: string}} converted markup and statistics
 */
export function convertLegacyWiki(source, targetSlug) {
  if (typeof source !== 'string') throw new TypeError('source markup must be a string');
  const slug = normalizeTargetSlug(targetSlug);
  const counters = {
    headingsH1: 0,
    headingsH2: 0,
    headingsH3: 0,
    headingsH4: 0,
    headingsH5: 0,
    headingsH6: 0,
    toc: 0,
    images: 0,
    red: 0,
    boldItalic: 0,
    emailLinks: 0,
  };

  // Work line by line so that only syntax at the start/end of a line is touched.
  let lines = source
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''));

  // 1. Legacy headings such as ===H2=== and ====H3==== -> ATX headings for YFM.
  //    The old editor stored the level as the number of '=' minus one.
  lines = lines.map((line, index) => {
    const match = /^(=+)\s*(\S.*?)\s*\1$/.exec(line);
    if (match === null) return line;
    const level = match[1].length - 1;
    if (level < 1 || level > 6) {
      throw new Error(`Unsupported legacy heading at line ${index + 1}: ${JSON.stringify(line)}`);
    }
    const title = match[2].trim();
    counters[`headingsH${level}`] += 1;
    return `${'#'.repeat(level)} ${title}`;
  });

  // 2. Legacy table-of-contents macro -> new editor dynamic block.
  lines = lines.map((line) => {
    if (line.trim() !== '{{toc}}') return line;
    counters.toc += 1;
    return `{% toc page="/${slug}" from="h1" to="h6" %}`;
  });

  // 3. Legacy attachment image references -> Markdown images in the target
  //    page resources. Non-image attachments are not guessed at.
  lines = lines.map((line, index) => {
    const match = /^file:(\S+)$/.exec(line);
    if (match === null) {
      if (line.startsWith('file:')) {
        throw new Error(`Unsupported legacy file reference at line ${index + 1}: ${JSON.stringify(line)}`);
      }
      return line;
    }
    if (!IMAGE_FILE.test(match[1])) {
      throw new Error(
        `Unsupported legacy attachment at line ${index + 1}: only image file: references are converted (${match[1]})`,
      );
    }
    counters.images += 1;
    return `![](/${slug}/.files/${match[1]})`;
  });

  let body = lines.join('\n');

  // 4. Legacy red text: !!(red)TEXT!! -> {red}(TEXT). Existing ** strokes stay
  //    around the converted span, producing bold red text.
  body = body.replace(/!!\(red\)(.+?)!!/g, (_whole, text) => {
    counters.red += 1;
    return `{red}(${text})`;
  });

  // 5. Legacy bold+italic **//TEXT//** -> **_TEXT_**.
  body = body.replace(/\*\*\/\/(.+?)\/\/\*\*/g, (_whole, text) => {
    counters.boldItalic += 1;
    return `**_${text}_**`;
  });

  // 6. Legacy wiki links to an email address: ((address label)) -> Markdown.
  //    The label is optional in the new link.
  body = body.replace(
    /\(\(([^\s()]+@[^\s()]+)(?:\s+([^()\n]+?))?\s*\)\)/g,
    (_whole, address, label) => {
      counters.emailLinks += 1;
      return `[${(label ?? address).trim()}](mailto:${address})`;
    },
  );

  // 7. Put one empty line around each block-level element we converted. This is
  //    needed because the source often has a table directly against the TOC and
  //    a table directly against the following paragraph. Text line breaks inside
  //    a paragraph/table cell stay intact (YFM breaks lines at every newline).
  const input = body.split('\n');
  const out = [];
  let inTable = false;

  function trimBlankTail() {
    while (out.length > 0 && out[out.length - 1] === '') out.pop();
  }
  function blankLine() {
    if (out.length > 0 && out[out.length - 1] !== '') out.push('');
  }
  function isBlockStart(line) {
    return line === '#|' || /^(?:#{1,6} |\{%.*%\}|!\[.*\]\(.*\)$)/.test(line);
  }

  for (let i = 0; i < input.length; i += 1) {
    const line = input[i];
    const next = input[i + 1] ?? '';

    if (inTable) {
      out.push(line);
      if (line === '|#') {
        inTable = false;
        if (next !== '') out.push('');
      }
      continue;
    }

    if (line === '') {
      if (out.length > 0 && out[out.length - 1] !== '') out.push('');
      continue;
    }

    if (isBlockStart(line)) {
      blankLine();
      out.push(line);
      if (line === '#|') {
        inTable = true;
      } else if (next !== '') {
        out.push('');
      }
      continue;
    }

    out.push(line);
  }

  trimBlankTail();
  const converted = `${out.join('\n')}\n`;

  // 8. Guardrails against silently dropping or leaving legacy-only syntax behind.
  const remainingLegacy = [];
  converted.split('\n').forEach((line, index) => {
    let reason;
    if (/^={2,}\s*$/.test(line) || /^={2,}.*={2,}$/.test(line)) reason = 'legacy heading';
    else if (/\{\{[^{}]*\}\}/.test(line)) reason = 'legacy template';
    else if (/^\s*file:/.test(line)) reason = 'legacy file reference';
    else if (/!!(?:\([^)]*\))?[^!\n]+!!/.test(line)) reason = 'legacy color markup';
    else if (/\(\([^()\n]*@[^()\n]*\)\)/.test(line)) reason = 'legacy email link';
    else if (/\(\([^()\n]+\)\)/.test(line)) reason = 'unconverted wiki link';
    else if (/\*\*\/\/|\/\/\*\*/.test(line)) reason = 'legacy bold-italic markup';
    if (reason !== undefined) {
      remainingLegacy.push(`- line ${index + 1}: ${reason}: ${JSON.stringify(line)}`);
    }
  });
  if (remainingLegacy.length > 0) {
    throw new Error(`Legacy markup remains after conversion:\n${remainingLegacy.join('\n')}`);
  }
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(converted)) {
    throw new Error('Converted text contains unexpected control characters');
  }

  return { content: converted, counters, targetSlug: slug };
}

/**
 * Run the command-line interface.
 * @param {string[]} argv process arguments including node and script paths
 * @returns {Promise<void>} resolves after writing the output
 */
async function main(argv) {
  const args = argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log(USAGE);
    return;
  }
  const [sourcePath, outputPath, targetSlug] = args;
  if (!sourcePath || !outputPath || !targetSlug || args.length > 3) {
    throw new Error(USAGE);
  }
  const source = await readFile(sourcePath, 'utf8');
  const result = convertLegacyWiki(source, targetSlug);
  await writeFile(outputPath, result.content, 'utf8');
  console.log(
    JSON.stringify(
      {
        output: outputPath,
        sourceChars: source.length,
        convertedChars: result.content.length,
        counters: result.counters,
        targetSlug: result.targetSlug,
      },
      null,
      2,
    ),
  );
}

const invokedPath = process.argv[1] === undefined ? '' : pathToFileURL(process.argv[1]).href;
if (import.meta.url === invokedPath) {
  main(process.argv).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
