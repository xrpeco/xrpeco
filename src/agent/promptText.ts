import { fbs } from 'fbtee';
import type { Prompt } from './followUps.ts';

/** The words a chip sends as the user's question. ['prefecture'] is '' when the visitor has not picked one. */
export const promptText = ({ box, household, key }: Prompt, prefecture: string): string => {
  const title = box?.title ?? '';

  switch (key) {
    case 'alert_pref':
      return prefecture
        ? fbs(
            ['Is there an alert in ', fbs.param('prefecture', prefecture), ' now?'],
            'Agent chip: ask for current alerts in the visitor’s prefecture',
          )
        : fbs(
            'Are there any alerts in Japan now?',
            'Agent chip: ask for current alerts nationwide',
          );
    case 'box_donate':
      return fbs(
        ['Donate 5 XRP to 「', fbs.param('title', title), '」'],
        'Agent chip: prepare a 5 XRP donation to the named box',
      );
    case 'box_money':
      return fbs(
        ['Where did the money for 「', fbs.param('title', title), '」 go?'],
        'Agent chip: ask how the named box spent its money',
      );
    case 'box_pledge':
      return fbs(
        ['How do I pledge to 「', fbs.param('title', title), '」?'],
        'Agent chip: ask how to pledge (escrow) to the named 備え募金 box',
      );
    case 'box_trust':
      return fbs(
        ['Is 「', fbs.param('title', title), '」 trustworthy?'],
        'Agent chip: ask whether the named donation box can be trusted',
      );
    case 'boxes_all':
      return fbs('Show all donation boxes', 'Agent chip: list every donation box');
    case 'boxes_near':
      return prefecture
        ? fbs(
            ['Which donation boxes are in ', fbs.param('prefecture', prefecture), '?'],
            'Agent chip: find donation boxes in the visitor’s prefecture',
          )
        : fbs('Which donation boxes can I give to?', 'Agent chip: find donation boxes');
    case 'explain_tx':
      return fbs(
        'What is this transaction?',
        'Agent chip: ask what the transaction on screen is (a gift, a pledge, a grant, a release...)',
      );
    case 'family_safety':
      return fbs(
        'How can I see if my family is safe?',
        'Agent chip: ask how to follow family safety reports',
      );
    case 'my_gifts':
      return fbs(
        'Where did my money go?',
        'Agent chip: ask the agent to follow the visitor’s own gifts',
      );
    case 'my_hanko':
      return fbs('How does my stamp book work?', 'Agent chip: ask about the stamp book');
    case 'pay_offline':
      return fbs('How do I pay with no signal?', 'Agent chip: ask how offline payment works');
    case 'receive_offline':
      return fbs(
        'How do I receive a payment with no signal?',
        'Agent chip: ask how to receive an offline payment',
      );
    case 'relief_check':
      return household
        ? fbs(
            [
              'Is the household I selected (',
              fbs.param('household', household),
              ') eligible for relief?',
            ],
            'Agent chip: ask whether the household picked on the relief page (id like hh-tanaka, keep as is) gets disaster relief',
          )
        : fbs(
            'Is the Sato household (hh-sato) eligible for relief?',
            'Agent chip: ask whether the sample Sato household (id hh-sato, keep as is) gets disaster relief',
          );
    case 'safe_offline':
      return fbs(
        'How do I report that I am safe without signal?',
        'Agent chip: ask how to send a safety report offline',
      );
    case 'safety_report':
      return fbs(
        'How do I let my family know I am safe?',
        'Agent chip: ask how to send a safety report to family',
      );
    case 'shelters':
      return fbs('Where is the nearest shelter?', 'Agent chip: ask for nearby shelters');
    case 'sonae_pledge':
      return fbs(
        'How do I make a 備え募金 pledge?',
        'Agent chip: ask how to deposit a SONAE pledge that is released by a strong quake',
      );
    case 'verify_gift':
      return fbs('How can I check where my gift went?', 'Agent chip: ask how a gift is verified');
    case 'what_sonae':
      return fbs(
        'What is a 備え募金 (disaster pledge)?',
        'Agent chip: ask what a SONAE (pledge before a disaster) box is',
      );
  }
};
