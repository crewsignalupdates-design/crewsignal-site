#!/usr/bin/env node
/**
 * Dependency-free regression cases for reader-facing URL bases.
 * Usage: node scripts/test-audit-site-links.mjs [--audit-script path/to/audit-site-links.mjs]
 * Creates isolated temporary fixtures, makes no network requests, and removes
 * only the temporary directory it creates. Does not edit public/ or the checker.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--audit-script')) {
  console.error('Usage: node scripts/test-audit-site-links.mjs [--audit-script path]');
  process.exit(2);
}
const auditScript = args.length ? path.resolve(args[1]) : fileURLToPath(new URL('./audit-site-links.mjs', import.meta.url));
if (!fs.existsSync(auditScript)) {
  console.error('Audit script not found: ' + auditScript);
  process.exit(2);
}
const exact = '/reports/contract-architecture/CWA-AFA/Spirit/modification/';
const lower = exact.toLowerCase();
const pdf = '/reports/contract-architecture/CWA-AFA/Spirit/contract/proof.pdf';
const rules = `${exact} ${lower} 301!\n${lower} ${exact}index.html 200\n/reports/contract-architecture/cwa-afa/* /reports/contract-architecture/CWA-AFA/:splat 301!\n`;
const cases = [
  {
    name: 'relative PDF fails at lowercase reader URL',
    html: '<title>Spirit fixture</title><a href="../contract/proof.pdf">Evidence</a>',
    redirects: rules,
    errors: 1
  },
  {
    name: 'absolute stored-case PDF path works',
    html: `<title>Spirit fixture</title><a href="${pdf}">Evidence</a>`,
    redirects: rules,
    errors: 0
  },
  {
    name: 'explicit HTML base controls relative URLs',
    html: `<base href="https://crewsignal.org${exact}"><title>Spirit fixture</title><a href="../contract/proof.pdf">Evidence</a>`,
    redirects: rules,
    errors: 0
  },
  {
    name: 'canonical 200 rewrite checked without a forced redirect',
    html: `<link rel="canonical" href="https://crewsignal.org${lower}"><title>Spirit fixture</title><a href="../contract/proof.pdf">Evidence</a>`,
    redirects: rules.slice(rules.indexOf('\n') + 1),
    errors: 1
  }
];

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'crewsignal-link-audit-'));
let failures = 0;
try {
  for (const [index, fixture] of cases.entries()) {
    const root = path.join(temporary, String(index), 'public');
    const htmlFile = path.join(root, exact.slice(1), 'index.html');
    const pdfFile = path.join(root, pdf.slice(1));
    fs.mkdirSync(path.dirname(htmlFile), { recursive: true });
    fs.mkdirSync(path.dirname(pdfFile), { recursive: true });
    fs.writeFileSync(htmlFile, fixture.html);
    // The checker tests file resolution; this is deliberately a tiny dummy asset.
    fs.writeFileSync(pdfFile, '%PDF-1.0\nfixture for path-resolution testing only\n');
    fs.writeFileSync(path.join(root, '_redirects'), fixture.redirects);
    const run = spawnSync(process.execPath, [auditScript, '--strict', '--json', root], { encoding: 'utf8' });
    try {
      assert.ifError(run.error);
      assert.equal(run.signal, null, 'checker terminated by signal');
      const report = JSON.parse(run.stdout);
      assert.equal(run.status, fixture.errors ? 1 : 0, 'strict exit status');
      assert.equal(report.errors, fixture.errors, 'error count');
      assert.equal(report.review, 0, 'unexpected review findings');
      if (fixture.errors) {
        assert.equal(report.findings.length, 1, 'one precise reader-base failure');
        const finding = report.findings[0];
        assert.equal(finding.kind, 'missing-target');
        assert.equal(finding.href, '../contract/proof.pdf');
        assert.equal(finding.readerBase, 'https://crewsignal.org' + lower);
        assert.equal(finding.target, null);
      }
      console.log('PASS ' + fixture.name);
    } catch (error) {
      failures++;
      console.error('FAIL ' + fixture.name + ': ' + error.message);
      if (run.stderr) console.error(run.stderr.trim());
    }
  }
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}
console.log(`${cases.length - failures}/${cases.length} link-audit regression cases passed.`);
if (failures) process.exitCode = 1;
