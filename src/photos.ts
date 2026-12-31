import { Person, Refused, SignedOut, TryLater } from './api';

const AT_ONCE = 4;
const TABLE = 'photos';

interface Photo {
	person: string;
	/** The number 2ofMe gave with it. */
	version: number;
	image: ArrayBuffer;
}

function done<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error ?? new Error('The storage did not answer'));
	});
}

/** One change, once it is really written: a request can succeed and its change still be undone. */
function written(db: IDBDatabase, work: (table: IDBObjectStore) => void): Promise<void> {
	return new Promise((resolve, reject) => {
		const change = db.transaction(TABLE, 'readwrite');
		change.oncomplete = () => resolve();
		change.onabort = () => reject(change.error ?? new Error('The storage did not keep it'));
		work(change.objectStore(TABLE));
	});
}

/** People's photos. They stay on this device, in the app's own storage: never in the vault, so never synced. */
export class Photos {
	private readonly kept = new Map<string, { version: number; url: string }>();
	private opening: Promise<IDBDatabase | null> | null = null;
	private closed = false;
	/** Counts the updates: a new one stops the one before. */
	private turn = 0;

	constructor(
		/** One storage for each vault and account. */
		private readonly name: string,
		private readonly changed: () => void,
	) {}

	/** The address to show, on this device. */
	url(person: string): string | undefined {
		return this.kept.get(person)?.url;
	}

	/** Reads those kept from before. A device that keeps nothing still shows the ones it downloads. */
	load(): Promise<IDBDatabase | null> {
		return (this.opening ??= this.open().catch((e: unknown) => {
			console.error('2ofMe: photos can’t be kept on this device', e);
			return null;
		}));
	}

	private async open(): Promise<IDBDatabase> {
		const request = indexedDB.open(this.name, 1);
		request.onupgradeneeded = () => request.result.createObjectStore(TABLE, { keyPath: 'person' });
		const db = await done(request);
		db.onversionchange = () => db.close(); // being deleted
		try {
			for (const photo of await done(db.transaction(TABLE).objectStore(TABLE).getAll() as IDBRequest<Photo[]>)) this.show(photo);
		} catch (e) {
			db.close();
			throw e;
		}
		if (!this.closed) this.changed();
		return db;
	}

	private show({ person, version, image }: Photo): void {
		if (this.closed) return;
		this.hide(person);
		this.kept.set(person, { version, url: URL.createObjectURL(new Blob([image], { type: 'image/jpeg' })) });
	}

	private hide(person: string): void {
		const photo = this.kept.get(person);
		if (photo) URL.revokeObjectURL(photo.url);
		this.kept.delete(person);
	}

	/** Downloads the new ones, and drops those of people who have none now or are no longer listed. */
	async update(people: Person[], download: (person: string) => Promise<ArrayBuffer>, still: () => boolean): Promise<void> {
		const turn = ++this.turn;
		const db = await this.load();
		const on = () => !this.closed && turn === this.turn && still();
		if (!on()) return;
		const keep = async (work: (table: IDBObjectStore) => void) => {
			try {
				if (db) await written(db, work);
			} catch (e) {
				console.error('2ofMe: the photos kept did not change', e); // no room left, say: it is tried again next time
			}
		};
		const wanted = new Map(people.filter((p) => p.photo).map((p) => [p.person, p.photo as number]));
		const drop = (people: string[]) => {
			for (const person of people) this.hide(person);
			return keep((table) => people.forEach((person) => table.delete(person)));
		};
		// Those on the device, and not only those shown: one that could not be deleted before is tried again.
		const here = db ? await done(db.transaction(TABLE).objectStore(TABLE).getAllKeys()).catch(() => []) : [];
		if (!on()) return;
		const old = [...new Set([...(here as string[]), ...this.kept.keys()])].filter((person) => !wanted.has(person));
		if (old.length) {
			await drop(old);
			if (!on()) return;
		}
		const missing = [...wanted].filter(([person, version]) => this.kept.get(person)?.version !== version);
		let stop = false;
		const work = async () => {
			for (let next = missing.shift(); next && !stop && on(); next = missing.shift()) {
				const [person, version] = next;
				try {
					const photo = { person, version, image: await download(person) };
					if (!on()) return;
					this.show(photo);
					await keep((table) => void table.put(photo));
					this.changed();
				} catch (e) {
					// No connection, or 2ofMe asked to wait: the next sync goes on. One photo refused stops no other.
					if (e instanceof TryLater || e instanceof SignedOut) stop = true;
					else if (e instanceof Refused && e.status === 404 && on()) await drop([person]); // taken away, or private since
				}
			}
		};
		await Promise.all(Array.from({ length: AT_ONCE }, work));
		if (on()) this.changed();
	}

	private stop(): void {
		this.closed = true;
		for (const person of [...this.kept.keys()]) this.hide(person);
	}

	/** The plugin is off, or someone else signs in: nothing more is shown or kept. */
	close(): void {
		this.stop();
		void this.opening?.then((db) => db?.close());
	}

	/** Deletes them from this device. */
	async forget(): Promise<void> {
		this.stop();
		const db = await this.opening;
		if (db) await written(db, (table) => table.clear()).catch(() => undefined); // empty, should the rest fail
		db?.close();
		await done(indexedDB.deleteDatabase(this.name)).catch((e: unknown) => console.error('2ofMe: photos were not deleted', e));
	}
}
