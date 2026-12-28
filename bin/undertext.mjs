#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { readFile, readdir, readlink, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { scan, sanitize, toSarif } from '../dist/index.js';

const usage = `undertext scan <files or folders...> [--json out.json] [--sarif out.sarif]
               [--fail-on instruction|suspicious|none] [--no-model]
undertext clean <file> -o <file> [--no-model]`;

const textFile = /(?:\.(?:md|markdown|mdown|mkd|mkdn|html?|xhtml|txt|text|jsonc?|ya?ml|toml|csv|log|xml)$|^(?:README|LICENSE|CHANGELOG|CONTRIBUTING|NOTICE)$)/i;
const terminal = value => String(value).replace(/[\x00-\x1F\x7F-\x9F\u202A-\u202E\u2066-\u2069]/gu,
  character => `\\u{${character.codePointAt(0).toString(16)}}`);

async function listFiles(path, explicit = true) {
  const info = await stat(path);
  if (info.isFile()) return [path];
  if (!info.isDirectory()) throw new Error(`Expected a regular file or directory: ${path}`);
  const files = [];
  const entries = await readdir(path, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    const child = join(path, entry.name);
    if (entry.isDirectory() && !['.git', 'node_modules'].includes(entry.name)) {
      for (const file of await listFiles(child, false)) files.push(file);
    } else if (entry.isFile() && textFile.test(basename(child))) {
      files.push(child);
    }
  }
  if (explicit && !files.length) throw new Error(`No supported text files in ${path}`);
  return files;
}

// One string holds at most about 512 million characters. Write the same text as
// JSON.stringify(results, null, 2) in pieces so that large scans still get a report.
function* reportJson(results) {
  const indented = (value, depth) => JSON.stringify(value, null, 2).replaceAll('\n', '\n' + ' '.repeat(depth));
  let text = '[';
  for (const [index, result] of results.entries()) {
    text += `${index ? ',' : ''}\n  {`;
    for (const [position, [key, value]] of Object.entries(result).entries()) {
      text += `${position ? ',' : ''}\n    ${JSON.stringify(key)}: `;
      if (key === 'findings' && value.length) {
        for (const [item, finding] of value.entries()) {
          text += `${item ? ',' : '['}\n      ${indented(finding, 6)}`;
          if (text.length > 1_000_000) {
            yield text;
            text = '';
          }
        }
        text += '\n    ]';
      } else {
        text += indented(value, 4);
      }
    }
    text += '\n  }';
    if (text.length > 1_000_000) {
      yield text;
      text = '';
    }
  }
  yield text + '\n]\n';
}

function existingPath(file) {
  return realpath(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
}

async function reportDestination(file) {
  const existing = await existingPath(file);
  if (existing) return existing;
  // Resolve the parent of a new report before checking for aliases.
  const parent = await realpath(dirname(file));
  const path = join(parent, basename(file));
  const target = await readlink(path).catch(error => {
    if (!['ENOENT', 'EINVAL'].includes(error.code)) throw error;
  });
  // A symlink can already point to a report that this scan has yet to create.
  if (target === undefined) return path;
  return reportDestination(isAbsolute(target) ? target : parent + sep + target).catch(error => {
    // If the link points into a missing directory, write at the requested path.
    if (error.code === 'ENOENT') return path;
    throw error;
  });
}

async function writeOutput(destination, text) {
  const mode = await stat(destination).then(info => info.mode & 0o777, error => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  const temporary = join(dirname(destination), `.undertext-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, text, { flag: 'wx', mode });
    await rename(temporary, destination);
  } finally {
    await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

async function run(args) {
  const [command, ...tokens] = args;
  if (!command || ['--help', '-h', 'help'].includes(command)) {
    console.log(usage);
    return 0;
  }
  if (!['scan', 'clean'].includes(command)) throw new Error(`Unknown command: ${command}\n${usage}`);
  const { values, positionals } = parseArgs({
    args: tokens,
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      'no-model': { type: 'boolean' },
      ...(command === 'scan' ? {
        json: { type: 'string' }, sarif: { type: 'string' }, 'fail-on': { type: 'string', default: 'instruction' },
      } : { output: { type: 'string', short: 'o' } }),
    },
  });
  if (values.help) {
    console.log(usage);
    return 0;
  }
  const useModel = !values['no-model'];
  if (command === 'clean') {
    if (positionals.length !== 1 || !values.output) throw new Error(usage);
    const [name] = positionals;
    const input = await readFile(name, 'utf8');
    const result = await scan(input, { name, useModel });
    await writeOutput(await existingPath(values.output) ?? resolve(values.output), sanitize(input, result));
    console.log(`Wrote ${terminal(values.output)}`);
    return 0;
  }
  if (!positionals.length || !['instruction', 'suspicious', 'none'].includes(values['fail-on'])) {
    throw new Error(usage);
  }
  const [jsonPath, sarifPath] = await Promise.all([values.json, values.sarif].map(file =>
    file ? reportDestination(file) : undefined));
  const outputPaths = [jsonPath, sarifPath].filter(Boolean);
  const excluded = new Set(outputPaths);
  if (excluded.size !== outputPaths.length) throw new Error('Choose separate paths for JSON and SARIF output.');
  const paths = new Map();
  for (const path of positionals) {
    for (const name of await listFiles(path)) {
      const key = await realpath(name);
      if (excluded.has(key)) {
        if (name === path) throw new Error(`Report destination is also an explicit input: ${name}`);
        continue;
      }
      if (!paths.has(key)) paths.set(key, name);
    }
  }
  if (!paths.size) throw new Error('No input files remain after excluding report destinations.');
  const results = [];
  for (const name of paths.values()) {
    const result = await scan(await readFile(name, 'utf8'), { name, useModel });
    results.push(result);
    console.log(`\n${terminal(name)} · ${result.summary.total} finding(s)`);
    for (const finding of result.findings) {
      const decoded = finding.decoded.trim().replace(/\s+/gu, ' ');
      console.log(`  ${finding.line}:${finding.column}  ${finding.kind.padEnd(16)}  ${finding.verdict.padEnd(11)}  ${terminal(decoded.slice(0, 160)) || '(no printable payload)'}`);
    }
  }
  if (jsonPath) await writeOutput(jsonPath, reportJson(results));
  if (sarifPath) await writeOutput(sarifPath, JSON.stringify(toSarif(results), null, 2) + '\n');
  if (values['fail-on'] === 'none') return 0;
  return results.some(({ summary }) => summary.instruction || (values['fail-on'] === 'suspicious' && summary.suspicious)) ? 2 : 0;
}

try {
  process.exitCode = await run(process.argv.slice(2));
} catch (error) {
  console.error(terminal(error instanceof Error ? error.message : error));
  process.exitCode = 1;
}
