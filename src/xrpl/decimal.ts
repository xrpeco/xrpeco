// Ledger token amounts are decimal text of up to 16 significant digits; floats would round them.
export type Decimal = { digits: bigint; scale: number };

export const parseDecimal = (text: string): Decimal | null => {
  const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(text);

  if (!match) {
    return null;
  }

  const [, whole, fraction = '', exponent = '0'] = match;
  const scale = fraction.length - Number(exponent);
  const digits = BigInt(whole + fraction);

  return normalize({ digits, scale });
};

// Negative scales come from exponent notation such as 2e3; they become whole numbers.
const normalize = ({ digits, scale }: Decimal): Decimal =>
  scale >= 0 ? { digits, scale } : { digits: digits * 10n ** BigInt(-scale), scale: 0 };

export const compareDecimal = (a: Decimal, b: Decimal): number => {
  const scale = Math.max(a.scale, b.scale);
  const x = a.digits * 10n ** BigInt(scale - a.scale);
  const y = b.digits * 10n ** BigInt(scale - b.scale);

  return x === y ? 0 : x < y ? -1 : 1;
};

export const formatDecimal = ({ digits, scale }: Decimal): string => {
  if (scale === 0) {
    return digits.toString();
  }

  const text = digits.toString().padStart(scale + 1, '0');

  return `${text.slice(0, -scale)}.${text.slice(-scale)}`;
};

// Raised by 1% and rounded up to 15 significant digits: a ceiling the ledger can store as an IOU value.
const SIGNIFICANT_DIGITS = 15;

export const sendLimit = ({ digits, scale }: Decimal): Decimal => {
  let raised = digits * 101n;
  let raisedScale = scale + 2;
  const extra = raised.toString().length - SIGNIFICANT_DIGITS;

  if (extra > 0) {
    const unit = 10n ** BigInt(extra);
    raised = (raised + unit - 1n) / unit;
    raisedScale -= extra;
  }

  let result = normalize({ digits: raised, scale: raisedScale });

  while (result.scale > 0 && result.digits % 10n === 0n) {
    result = { digits: result.digits / 10n, scale: result.scale - 1 };
  }

  return result;
};
