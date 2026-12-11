import * as v from 'valibot';

// Malformed items are dropped one by one so one bad entry never hides the rest (a warning, a quake, a news item).
export const lenientArray = <T extends v.GenericSchema>(schema: T) =>
  v.pipe(
    v.unknown(),
    v.transform((input) =>
      (Array.isArray(input) ? input : []).flatMap((item): Array<v.InferOutput<T>> => {
        const parsed = v.safeParse(schema, item);

        return parsed.success ? [parsed.output] : [];
      }),
    ),
  );
