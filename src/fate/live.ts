import { defineLiveStream } from 'void/live';

// Anonymous visitors subscribe too, so signed-out pages update live. Every topic here carries
// public data only (campaign ids and changed field names). Add `onSubscribe` to restrict
// topics before publishing anything private on this stream.
export const fateStream = defineLiveStream({
  allowAnonymousControl: true,
  id: 'fate',
});
