import { availableParallelism } from 'node:os';
import { places } from './places.ts';
import { type Result, Sandbox, type Setup, setups } from './sandbox.ts';

export type Cell = Result & { blocked: boolean };
export type Grid = Record<string, Record<Setup, Cell>>;

/** Every place with every setup, each in its own repo, a few at a time. */
export async function runPlaces(): Promise<Grid> {
  const grid: Grid = {};
  const queue = Object.keys(places).flatMap((place) => {
    grid[place] = {} as Record<Setup, Cell>;
    return setups.map((setup) => ({ place, setup }));
  });
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      using sandbox = new Sandbox();
      await sandbox.create(job.setup);
      const { cwd, flags } = await places[job.place](sandbox);
      grid[job.place][job.setup] = await sandbox.badCommit(cwd, flags);
    }
  };
  await Promise.all(Array.from({ length: Math.max(2, availableParallelism() - 1) }, worker));
  return grid;
}

if (import.meta.main) {
  const grid = await runPlaces();
  const width = Math.max(...Object.keys(grid).map((place) => place.length)) + 2;
  const row = (head: string, cells: string[]) =>
    console.log((head.padEnd(width) + cells.map((cell) => cell.padEnd(19)).join('')).trimEnd());
  row('', [...setups]);
  for (const [place, cells] of Object.entries(grid))
    row(
      place,
      setups.map((setup) => (cells[setup].blocked ? 'blocked' : 'COMMITTED')),
    );
}
