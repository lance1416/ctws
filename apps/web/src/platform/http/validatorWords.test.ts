import { expect, it } from 'vitest'
import { validatorWords } from './validatorWords'

it.each([
  [
    'body/title Too big: expected string to have <=500 characters',
    'Too long: the title can have 500 characters at most.',
  ],
  [
    'body/body Too big: expected string to have <=200000 characters',
    'Too long: the text can have 200,000 characters at most.',
  ],
  [
    'body/givenName Too big: expected string to have <=200 characters',
    'Too long: the given name can have 200 characters at most.',
  ],
  [
    'body/aliases/0/name Too big: expected string to have <=200 characters',
    'Too long: the name can have 200 characters at most.',
  ],
  [
    'body/constructor Too big: expected string to have <=9 characters',
    'Too long: 9 characters at most.',
  ],
  ['body/attachments Too big: expected array to have <=20 items', 'Too many: 20 at most.'],
  ['body/attachments/0 Invalid URL', 'Use a web address, like github.com/acme.'],
  [
    'body/url Invalid URL, body/url expected an http(s) url',
    'Use a web address, like github.com/acme.',
  ],
  ['body/parties a sent email is from you', 'A sent email is from you.'],
  [
    'body/ expected at least one field',
    'Something typed here can’t be saved. Check it and try again.',
  ],
  [
    'body/name Invalid input: expected string, received undefined',
    'Something typed here can’t be saved. Check it and try again.',
  ],
  [
    'A task with subtasks takes its status from them',
    'A task with subtasks takes its status from them',
  ],
  ['Not Found', 'Not Found'],
])('%s', (said, words) => expect(validatorWords(said)).toBe(words))
