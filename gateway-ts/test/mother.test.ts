import test from 'node:test';import assert from 'node:assert';import {MotherOperator} from '../src/mother.ts';
test('mother ensure',()=>{const m=new MotherOperator();m.ensure('a');m.ensure('a');m.ensure('b');assert.equal(m.list().length,2)});
