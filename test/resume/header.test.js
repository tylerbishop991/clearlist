import { test } from 'node:test';
import assert from 'node:assert/strict';
import { headerOf } from '../../server/resume/header.js';

test('name and contact lines come from the top of the résumé, read locally', () => {
  assert.deepEqual(headerOf('Jordan Rivera\nAustin, TX | jordan.rivera@example.com\n\nExperience\nSupport Analyst, Northwind'), { name: 'Jordan Rivera', contact: ['Austin, TX | jordan.rivera@example.com'] });
  assert.deepEqual(headerOf('**Sam Q. Sample**\n(214) 555-0100\nlinkedin.com/in/sam\nDallas, Texas'), { name: 'Sam Q. Sample', contact: ['(214) 555-0100', 'linkedin.com/in/sam', 'Dallas, Texas'] });
});

test('nothing is guessed: a first line that is not a name, and anything after the first heading, are left alone', () => {
  assert.equal(headerOf('Summary\nJordan Rivera').name, '', 'a heading first means no header');
  assert.equal(headerOf('Results-driven analyst with 4 years of SQL\njordan@example.com').name, '', 'a sentence is not a name');
  assert.deepEqual(headerOf('Jordan Rivera\nExperience\nphone 214 555 0100').contact, [], 'lines under a heading are not contact lines');
  assert.deepEqual(headerOf(''), { name: '', contact: [] });
});
