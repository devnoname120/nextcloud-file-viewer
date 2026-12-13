import assert from 'node:assert/strict';
import test from 'node:test';

import { parseGcode, MM_PER_INCH } from '../src/specialistRenderers/gcodeParser.mjs';

function endpoint(segment) {
  return [segment.x2, segment.y2];
}

test('parses absolute millimetre moves and separates rapids from cuts', () => {
  const result = parseGcode('G21 G90\nG0 X0 Y0\nG1 X10 Y0 F300\nG1 X10 Y10\n');

  assert.equal(result.segments.length, 2);
  assert.equal(result.segments[0].rapid, false);
  assert.deepEqual(endpoint(result.segments[1]), [10, 10]);
  assert.equal(result.bounds.maxX, 10);
  assert.equal(result.bounds.maxY, 10);
  assert.equal(result.stats.units, 'mm');
});

test('honours G91 relative positioning and returns to absolute with G90', () => {
  const result = parseGcode('G21\nG91\nG1 X1 Y0\nG1 X1 Y0\nG90\nG1 X5 Y5\n');

  assert.equal(result.segments.length, 3);
  assert.deepEqual(endpoint(result.segments[1]), [2, 0]);
  assert.deepEqual(endpoint(result.segments[2]), [5, 5]);
});

test('converts inch programs to millimetres', () => {
  const result = parseGcode('G20 G90\nG1 X1 Y0\n');

  assert.equal(result.segments.length, 1);
  assert.ok(Math.abs(result.segments[0].x2 - MM_PER_INCH) < 1e-9);
  assert.equal(result.stats.units, 'inch');
});

test('tessellates a clockwise I/J arc through the upper half plane', () => {
  const result = parseGcode('G21 G90\nG0 X0 Y0\nG2 X10 Y0 I5 J0\n');

  assert.equal(result.stats.arcs, 1);
  assert.ok(result.segments.length >= 24, `expected tessellated arc, got ${result.segments.length}`);
  assert.ok(Math.abs(result.segments.at(-1).x2 - 10) < 1e-6);
  assert.ok(Math.abs(result.segments.at(-1).y2) < 1e-6);
  assert.ok(result.bounds.maxY > 4.9, `expected arc above zero, maxY=${result.bounds.maxY}`);
  assert.ok(result.bounds.minY >= -1e-6);
});

test('tessellates a counter-clockwise arc through the lower half plane', () => {
  const result = parseGcode('G21 G90\nG0 X0 Y0\nG3 X10 Y0 I5 J0\n');

  assert.ok(result.bounds.minY < -4.9, `expected arc below zero, minY=${result.bounds.minY}`);
});

test('computes a full circle when the arc ends where it started', () => {
  const result = parseGcode('G21 G90\nG2 X0 Y0 I5 J0\n');

  assert.equal(result.stats.arcs, 1);
  assert.ok(result.segments.length >= 48);
  assert.ok(Math.abs(result.bounds.minX) < 1e-6);
  assert.ok(Math.abs(result.bounds.maxX - 10) < 1e-6);
  assert.ok(Math.abs(result.bounds.minY + 5) < 1e-6);
  assert.ok(Math.abs(result.bounds.maxY - 5) < 1e-6);
});

test('supports radius arcs and clamps impossible radii instead of throwing', () => {
  const result = parseGcode('G21 G90\nG0 X0 Y0\nG3 X10 Y0 R5\nG2 X0 Y0 R1\n');

  assert.equal(result.stats.arcs, 2);
  assert.ok(result.bounds.minY < -4.9);
  assert.ok(Number.isFinite(result.bounds.maxY));
});

test('supports G90.1 absolute arc centres', () => {
  const result = parseGcode('G21\nG92 X10 Y10\nG90.1\nG2 X20 Y10 I15 J10\n');

  assert.equal(result.stats.arcs, 1);
  // Absolute centre (15, 10) yields a semicircle above the chord; a relative
  // centre would have been (25, 20) and placed the arc far away.
  assert.ok(result.bounds.maxX < 21);
  assert.ok(result.bounds.maxY > 14.9, `expected the upper semicircle, maxY=${result.bounds.maxY}`);
  assert.ok(result.bounds.minY > 9.9);
});

test('ignores comments, line numbers and checksums', () => {
  const result = parseGcode('N10 G21 G90\nN20 G1 X5 Y5 (move) ; trailing comment*42\n');

  assert.equal(result.segments.length, 1);
  assert.deepEqual(endpoint(result.segments[0]), [5, 5]);
});

test('G92 sets the current position without drawing', () => {
  const result = parseGcode('G21\nG92 X0 Y0\nG1 X10 Y0\n');

  assert.equal(result.segments.length, 1);
  assert.deepEqual(endpoint(result.segments[0]), [10, 0]);
});

test('tracks tool changes and applies them to following moves', () => {
  const result = parseGcode('G21\nT1 M6\nG1 X10 Y0\nT2 M6\nG1 X10 Y10\n');

  assert.deepEqual(result.tools, [0, 1, 2]);
  assert.equal(result.segments[0].tool, 1);
  assert.equal(result.segments[1].tool, 2);
});

test('treats G28 as a rapid travel to the machine origin', () => {
  const result = parseGcode('G21\nG1 X10 Y10\nG28\n');

  assert.equal(result.segments.length, 2);
  assert.equal(result.segments[1].rapid, true);
  assert.deepEqual(endpoint(result.segments[1]), [0, 0]);
});

test('keeps modal motion for lines that only carry coordinates', () => {
  const result = parseGcode('G21 G90\nG1 X10\nY10\n');

  assert.equal(result.segments.length, 2);
  assert.equal(result.segments[1].rapid, false);
  assert.deepEqual(endpoint(result.segments[1]), [10, 10]);
});

test('stops at the segment budget and reports truncation', () => {
  const result = parseGcode('G21\nG1 X1\nX2\nX3\nX4\nX5\n', { maxSegments: 2 });

  assert.equal(result.segments.length, 2);
  assert.equal(result.stats.truncated, true);
});

test('counts Z layers for 3D-printer style programs', () => {
  const result = parseGcode('G21\nG1 Z0.2\nG1 X10 Y0\nG1 Z0.4\nG1 X10 Y10\n');

  assert.equal(result.stats.layers, 2);
  assert.ok(result.segments.every(segment => Number.isFinite(segment.z)));
});

test('ignores axis words on M-code parameter lines', () => {
  const result = parseGcode([
    'G21',
    'G1 X10 Y10 F100',
    'M201 X4000 Y4000 Z400 E5000',
    'G1 X20 Y20',
  ].join('\n'));
  assert.equal(result.bounds.maxX, 20);
  assert.equal(result.bounds.maxY, 20);
  assert.equal(result.segments.length, 2);
});

test('does not treat M-code T parameters as tool changes', () => {
  const result = parseGcode([
    'G21',
    'G1 X10 Y10',
    'M204 T1250',
    'G1 X20 Y20',
    'M104 T4000',
    'G1 X30 Y30',
  ].join('\n'));
  assert.deepEqual(result.tools, [0]);
});

test('counts a flat program at Z0 as one layer', () => {
  const result = parseGcode([
    'G21',
    'G90',
    'G1 X10 Y0 Z0',
    'G1 X20 Y0 Z0',
  ].join('\n'));
  assert.equal(result.layers, 1);
  assert.equal(result.segments[0].layer, 0);
});
