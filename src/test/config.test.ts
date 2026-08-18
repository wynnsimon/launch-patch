import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_PRESENTATION_GROUP,
  findManagedConfigurations,
  getManagedFieldState,
  parseConfigurationValue,
  updateManagedFields,
} from '../config';

test('updates every marked configuration and leaves unmarked configurations untouched', () => {
  const original = `{
  // keep this comment
  "version": "0.2.0",
  "configurations": [
    { "type": "debugger-a", "request": "attach", "name": "User config", "hostName": "untouched", "port": 5005 },
    { "type": "debugger-a", "request": "attach", "name": "Service A", "presentation": { "group": "${DEFAULT_PRESENTATION_GROUP}" }, "hostName": "old-1", "port": 8000 },
    { "type": "debugger-b", "request": "attach", "name": "Service B", "presentation": { "group": "${DEFAULT_PRESENTATION_GROUP}" }, "hostName": "old-2", "port": 9000 }
  ]
}`;

  const result = updateManagedFields(original, [
    { key: 'hostName', value: 'debug.example.com' },
    { key: 'port', value: 7000 },
  ]);

  assert.deepEqual(result.names, [
    'Service A',
    'Service B',
  ]);
  assert.match(result.content, /keep this comment/);
  assert.match(result.content, /"hostName": "untouched"/);
  assert.equal(result.content.match(/"hostName": "debug\.example\.com"/g)?.length, 2);
  assert.equal(result.content.match(/"port": 7000/g)?.length, 2);
  assert.match(result.content, /"hostName": "untouched", "port": 5005/);
});

test('adds hostName when a marked configuration does not have one', () => {
  const original = `{
  "configurations": [
    {
      "type": "debugger-a",
      "request": "attach",
      "name": "Service A",
      "presentation": { "group": "${DEFAULT_PRESENTATION_GROUP}" },
      "port": 9000
    }
  ]
}`;

  const result = updateManagedFields(original, [{ key: 'hostName', value: 'new-host' }]);

  assert.match(result.content, /"hostName": "new-host"/);
  assert.equal(findManagedConfigurations(result.content).length, 1);
});

test('does nothing when no configuration has the marker', () => {
  const original = '{ "configurations": [{ "name": "User config", "hostName": "old" }] }';
  const result = updateManagedFields(original, [{ key: 'hostName', value: 'new-host' }]);

  assert.deepEqual(result.names, []);
  assert.equal(result.content, original);
});

test('uses a custom configured presentation group', () => {
  const original = `{
  "configurations": [
    { "name": "Service A", "presentation": { "group": "team-debug" }, "hostName": "old-a" },
    { "name": "Service B", "presentation": { "group": "${DEFAULT_PRESENTATION_GROUP}" }, "hostName": "old-b" }
  ]
}`;

  const result = updateManagedFields(
    original,
    [{ key: 'hostName', value: 'new-host' }],
    'team-debug',
  );

  assert.deepEqual(result.names, ['Service A']);
  assert.match(result.content, /"name": "Service A".*"hostName": "new-host"/);
  assert.match(result.content, /"name": "Service B".*"hostName": "old-b"/);
});

test('reads current values and preserves their primitive types', () => {
  const original = `{
  "configurations": [
    { "name": "Service A", "presentation": { "group": "${DEFAULT_PRESENTATION_GROUP}" }, "hostName": "old-a", "port": 8000 },
    { "name": "Service B", "presentation": { "group": "${DEFAULT_PRESENTATION_GROUP}" }, "hostName": "old-b", "port": 8000 }
  ]
}`;

  const hostState = getManagedFieldState(original, 'hostName');
  const portState = getManagedFieldState(original, 'port');

  assert.equal(hostState.displayValue, 'old-a');
  assert.equal(hostState.mixed, true);
  assert.equal(portState.displayValue, '8000');
  assert.equal(portState.mixed, false);
  assert.equal(parseConfigurationValue('9000', portState.sample), 9000);
  assert.equal(parseConfigurationValue('new-host', hostState.sample), 'new-host');
});
