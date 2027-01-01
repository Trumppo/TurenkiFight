/**
 * One short, good-natured line about each invented costume, shown in the fighter
 * choice. Presentation only: nothing here reaches the simulation or the network.
 * The texts are a proposal; the owner judges them in a playtest. They are about
 * no real person or company and no other game's or story's character.
 */
import { isLookId, type LookId } from '../session/playerIdentity';

/** In code points. */
export const PERSONA_MAX_LENGTH = 60;

export const PERSONAS: Readonly<Record<LookId, string>> = {
  P1: 'Takki liehuu komeasti, vaikka ei tuule yhtään.',
  P2: 'Vuoro kestää kahdeksan tuntia. Tämäkin kestää.',
  P3: 'Astuu varovasti. Astiat helisevät silti naapurissa.',
  P4: 'Keppi on kävelyä varten. Yleensä.',
  P5: 'Pilli soi ja kaikki pysähtyy. Juna ehkä myös.',
  P6: 'Käsilaukussa on kaikkea. Varsinkin painoa.',
  P7: 'Tossut liukuvat kuin jäällä. Löylyt tekevät loput.',
  P8: 'Mopolla perille ennen muita. Kypärä on vain koriste.',
};

/** For an id with no costume, such as a stale stored value. */
export const UNKNOWN_PERSONA = 'Tuntematon matkustaja. Nousi ehkä väärään junaan.';

export const personaFor = (lookId: string): string => isLookId(lookId) ? PERSONAS[lookId] : UNKNOWN_PERSONA;
