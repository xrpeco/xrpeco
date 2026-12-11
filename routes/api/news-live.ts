import { defineHandler } from 'void';
import { newsStream } from '../../src/news/live.ts';

export const GET = defineHandler((c) => newsStream.connect(c));
export const POST = defineHandler((c) => newsStream.control(c));
