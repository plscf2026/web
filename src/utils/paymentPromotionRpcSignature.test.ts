import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Splits a SQL argument list string at top-level commas, respecting balanced
 * parentheses and single-quoted string literals.
 */
function splitSqlTopLevelArgs(argBody: string): string[] {
  const args: string[] = [];
  let current = '';
  let depth = 0;
  let inSingleQuote = false;

  for (let i = 0; i < argBody.length; i++) {
    const ch = argBody[i];
    if (inSingleQuote) {
      current += ch;
      if (ch === "'" && argBody[i + 1] === "'") {
        current += "'";
        i++;
      } else if (ch === "'") {
        inSingleQuote = false;
      }
      continue;
    }

    if (ch === "'") {
      inSingleQuote = true;
      current += ch;
    } else if (ch === '(') {
      depth++;
      current += ch;
    } else if (ch === ')') {
      depth--;
      current += ch;
    } else if (ch === ',' && depth === 0) {
      args.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }

  if (current.trim().length > 0) {
    args.push(current.trim());
  }
  return args;
}

/**
 * Extracts every runtime call site to `rpc_compute_expected_order_amount(...)`
 * inside a SQL script (excluding CREATE/COMMENT/GRANT/REVOKE DDL headers).
 */
function findFeeRpcCallArgCounts(sql: string): Array<{ line: number; argCount: number; snippet: string }> {
  const results: Array<{ line: number; argCount: number; snippet: string }> = [];
  const pattern = /\b(?:public\.)?rpc_compute_expected_order_amount\s*\(/gi;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(sql)) !== null) {
    const startIdx = match.index;
    const prefix = sql.slice(Math.max(0, startIdx - 120), startIdx);
    // Ignore DDL signatures such as CREATE OR REPLACE FUNCTION, COMMENT ON FUNCTION, REVOKE/GRANT ... ON FUNCTION
    if (/\b(FUNCTION|COMMENT\s+ON|GRANT\b|REVOKE\b)[\s\S]*$/i.test(prefix.split(';').pop() || '')) {
      if (/\b(?:CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION|COMMENT\s+ON\s+FUNCTION|(?:REVOKE|GRANT)[\s\S]*?\bON\s+FUNCTION)\s*$/i.test(prefix)) {
        continue;
      }
    }

    let idx = match.index + match[0].length;
    let depth = 1;
    let inSingleQuote = false;
    while (idx < sql.length && depth > 0) {
      const ch = sql[idx];
      if (inSingleQuote) {
        if (ch === "'" && sql[idx + 1] === "'") {
          idx++;
        } else if (ch === "'") {
          inSingleQuote = false;
        }
      } else if (ch === "'") {
        inSingleQuote = true;
      } else if (ch === '(') {
        depth++;
      } else if (ch === ')') {
        depth--;
      }
      idx++;
    }

    const argBody = sql.slice(match.index + match[0].length, idx - 1);
    const args = splitSqlTopLevelArgs(argBody);
    const line = sql.slice(0, startIdx).split(/\r?\n/).length;
    results.push({
      line,
      argCount: args.length,
      snippet: argBody.replace(/\s+/g, ' ').trim(),
    });
  }

  return results;
}

test('Every migration call to rpc_compute_expected_order_amount uses strictly 6 arguments (never 7)', () => {
  const migrationsDir = path.resolve(process.cwd(), 'supabase/migrations');
  const sqlFiles = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  assert.ok(sqlFiles.length > 0, 'Expected SQL migrations to exist');

  let totalCallsChecked = 0;
  for (const file of sqlFiles) {
    const content = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    const calls = findFeeRpcCallArgCounts(content);
    for (const call of calls) {
      totalCallsChecked++;
      assert.equal(
        call.argCount,
        6,
        `${file}:${call.line} calls rpc_compute_expected_order_amount with ${call.argCount} args instead of 6: (${call.snippet})`
      );
    }
  }

  assert.ok(totalCallsChecked >= 4, `Expected >=4 calls to rpc_compute_expected_order_amount across migrations, found ${totalCallsChecked}`);
});

test('20270406000000 migration preserves 6-arg fee validation, guardian eligibility, donation path, gateway_environment, and service_role grants', () => {
  const migrationPath = path.resolve(
    process.cwd(),
    'supabase/migrations/20270406000000_fix_promote_pending_order_fee_rpc_call.sql'
  );
  const sql = fs.readFileSync(migrationPath, 'utf8');

  assert.match(sql, /public\.is_guardian_eligible\(/);
  assert.match(sql, /v_order_type\s*=\s*'donation'/);
  assert.match(sql, /gateway_environment/);
  assert.match(sql, /photo_storage_path/);
  assert.match(sql, /parent_photo_storage_path/);
  assert.match(sql, /t_shirt_size/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.rpc_promote_pending_order_to_registration\(text, text, numeric, text, text\) FROM PUBLIC, anon, authenticated;/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.rpc_promote_pending_order_to_registration\(text, text, numeric, text, text\) TO service_role;/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.rpc_verify_payment\(text, text, text, numeric, text, text, jsonb\) FROM PUBLIC, anon, authenticated;/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.rpc_verify_payment\(text, text, text, numeric, text, text, jsonb\) TO service_role;/);
});
