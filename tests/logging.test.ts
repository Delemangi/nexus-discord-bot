import {
  ApplicationCommandOptionType,
  type CommandInteractionOption,
} from 'discord.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatOptions } from '@/utils/logging.js';

test('hides reminder text in the command log', () => {
  const options: CommandInteractionOption[] = [
    {
      name: 'create',
      options: [
        {
          name: 'message',
          type: ApplicationCommandOptionType.String,
          value: 'secret',
        },
        {
          name: 'when',
          type: ApplicationCommandOptionType.String,
          value: 'in 2 hours',
        },
      ],
      type: ApplicationCommandOptionType.Subcommand,
    },
  ];

  assert.equal(
    formatOptions(options),
    ' create [message:[hidden], when:in 2 hours]',
  );
});
