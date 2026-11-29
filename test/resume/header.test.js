import { test } from 'node:test';
import assert from 'node:assert/strict';
import { headerOf } from '../../server/resume/header.js';

test('name and contact lines come from the top of the résumé, read locally', () => {
  assert.deepEqual(headerOf('Jordan Rivera\nAustin, TX | jordan.rivera@example.com\n\nExperience\nSupport Analyst, Northwind'), { name: 'Jordan Rivera', contact: ['Austin, TX | jordan.rivera@example.com'] });
  assert.deepEqual(headerOf('**Sam Q. Sample**\n(214) 555-0100\nlinkedin.com/in/sam\nDallas, Texas\nSummary'), { name: 'Sam Q. Sample', contact: ['(214) 555-0100', 'linkedin.com/in/sam', 'Dallas, Texas'] });
  assert.deepEqual(headerOf('Jordan Rivera | Austin, TX | j@x.com\nExperience'), { name: 'Jordan Rivera', contact: ['Austin, TX · j@x.com'] }, 'a one-line header');
  assert.equal(headerOf('Jane Doe, PMP\njane@example.com').name, 'Jane Doe', 'a credential is not part of the name');
  assert.equal(headerOf('Łukasz Żółć\nlukasz@example.com\n+48 22 123 45 67').name, 'Łukasz Żółć');
  assert.equal(headerOf('JORDAN RIVERA\njordan@example.com').name, 'JORDAN RIVERA');
  // Found in a first-run walkthrough: a headline between the name and the contact line.
  assert.deepEqual(headerOf('Sam Sample\nQA Analyst | Backend integration testing\nsam.sample@example.com | Dallas, TX\n\nExperience'), { name: 'Sam Sample', contact: ['sam.sample@example.com | Dallas, TX'] }, 'one headline line is stepped over, not taken');
  assert.deepEqual(headerOf('Sam Sample\nQA Analyst\nSupport Engineer\nsam@example.com'), { name: '', contact: [] }, 'only one');
  assert.deepEqual(headerOf('Sam Sample\nExperience\nsam@example.com'), { name: '', contact: [] }, 'a section heading is not a headline');
  assert.deepEqual(headerOf('Sam Sample\nI like testing things\nsam@example.com'), { name: '', contact: [] }, 'a sentence is not a headline');
  // From review: none of these may give a name or someone else's contact.
  for (const t of ['Cover Letter\nQA Analyst\nsam@example.com', 'Acme Corp\nSupport Engineer\nhelp@acme.com | 555-123-4567', 'Sam Sample\nReferences: Jane Roe, QA Manager\njane.roe@example.com | 214-555-0100', 'Sam Sample\nDear Hiring Manager\nsam@example.com', 'Sam Sample\nContact information\nsam@example.com', 'Sam Sample\nManaged support for 3 clusters on EKS\nsam@example.com']) assert.deepEqual(headerOf(t), { name: '', contact: [] }, t);
  assert.equal(headerOf('Jordan Rivera\nSenior Application Support Analyst\njordan@example.com | (214) 555-0100').name, 'Jordan Rivera');
});

test('nothing is guessed: titles, labels and body lines are never a name or a contact line (review cases)', () => {
  for (const top of ['Senior QA Analyst\nJordan Rivera\nj@x.com', 'Curriculum Vitae\nj@x.com', 'Contact Information\nj@x.com', 'Technical Skills\nSQL', 'Dear Hiring Manager\nj@x.com', 'Summary\nJordan Rivera', 'Results-driven analyst with 4 years of SQL\njordan@example.com']) {
    assert.deepEqual(headerOf(top), { name: '', contact: [] }, top);
  }
  assert.deepEqual(headerOf('Jordan Rivera\nWORK EXPERIENCE\nQA Analyst, Northwind, 2019\nDallas, TX'), { name: '', contact: [] }, 'no email or phone by the name: nothing taken');
  assert.deepEqual(headerOf('Jordan Rivera\nj@x.com\nProfessional Experience\nSupport Analyst, Northwind\n555-123-4567 tickets').contact, ['j@x.com'], 'stops at the first line that is not contact');
  assert.deepEqual(headerOf('Jordan Rivera\nj@x.com\nSoftware Engineer, Google').contact, ['j@x.com']);
  assert.deepEqual(headerOf(''), { name: '', contact: [] });
});
