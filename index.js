import { PassThrough, Transform, pipeline } from "stream";
import { createDecipheriv, createHmac } from "crypto";
import undici from "undici";
import { Session } from "@spdl/widevine";
import { createWriteStream, writeFileSync, readFileSync, mkdirSync, existsSync } from "fs";
import { join } from "path";

let config = {
    spotify: {
        cookie: "",
        clientId: "",
        accessToken: "",
        accessTokenExpiry: 0
    },
    appleMusic: {
        enabled: false,
        bearer: "",
        musicUserToken: ""
    },
    download: {
        outputDir: "./downloads",
        trackTemplate: "{artist} - {title}",
        albumTemplate: "{albumArtist} - {album}",
        playlistTemplate: "{playlistName}",
        trackFilenameInAlbum: "{trackNumber} - {title}",
        trackFilenameInPlaylist: "{index} - {artist} - {title}",
        createArtistFolder: false,
        createAlbumTypeFolder: false,
        coverArtSize: 3000,
        embedLyrics: true,
        preferAppleMusicArtwork: true
    },
    metadata: {
        comment: "Downloaded with GreenLoader, available on https://github.com/paxsenix0/greenloader",
        addDownloadDate: false,
        customTags: {}
    },
    advanced: {
        concurrentDownloads: 1,
        retryAttempts: 3,
        retryDelay: 2000,
        skipExisting: true
    }
};

function generateDefaultConfig() {
    const defaultConfig = {
        spotify: {
            cookie: "YOUR_SP_DC_COOKIE_HERE",
            clientId: "",
            accessToken: "",
            accessTokenExpiry: 0
        },
        appleMusic: {
            enabled: false,
            bearer: "",
            musicUserToken: "YOUR_APPLE_MUSIC_USER_TOKEN_HERE"
        },
        download: {
            outputDir: "./downloads",
            trackTemplate: "{artist} - {title}",
            albumTemplate: "{albumArtist} - {album}",
            playlistTemplate: "{playlistName}",
            trackFilenameInAlbum: "{trackNumber} - {title}",
            trackFilenameInPlaylist: "{index} - {artist} - {title}",
            createArtistFolder: false,
            createAlbumTypeFolder: false,
            coverArtSize: 3000,
            embedLyrics: true,
            preferAppleMusicArtwork: true
        },
        metadata: {
            comment: "Downloaded with GreenLoader",
            addDownloadDate: false,
            customTags: {}
        },
        advanced: {
            concurrentDownloads: 1,
            retryAttempts: 3,
            retryDelay: 2000,
            skipExisting: true
        }
    };
    
    try {
        writeFileSync('./config.json', JSON.stringify(defaultConfig, null, 4));
        console.log('\n✓ Created default config.json');
        console.log('\n📝 Next steps:');
        console.log('   1. Open config.json');
        console.log('   2. Set your sp_dc cookie in spotify.cookie');
        console.log('   3. Customize other settings as needed');
        console.log('   4. Run: node script.js <spotify-url>\n');
        return true;
    } catch (error) {
        console.error(`\n❌ Failed to create config.json: ${error.message}\n`);
        return false;
    }
}

function saveConfig() {
    try {
        writeFileSync('./config.json', JSON.stringify(config, null, 4));
    } catch (error) {
        console.warn(`Failed to save config: ${error.message}`);
    }
}

if (process.argv.includes('--init')) {
    generateDefaultConfig();
    process.exit(0);
}

try {
    const configFile = readFileSync('./config.json', 'utf-8');
    config = { ...config, ...JSON.parse(configFile) };
    console.log('✓ Loaded config from config.json');
} catch (error) {
    console.log('ℹ Using default configuration (config.json not found)');
}

const BASE_API = "https://api.spotify.com/v1";
const OPEN_API = "https://open.spotify.com";
const SP_CLIENT = "https://spclient.wg.spotify.com";
const API_PARTNER = "https://api-partner.spotify.com/pathfinder/v1/query";

const APPLE_MUSIC = {
    CATALOG: "https://amp-api.music.apple.com/v1/catalog/us",
    PLAYBACK: "https://play.music.apple.com/WebObjects/MZPlay.woa/wa/webPlayback",
    BEARER: config.appleMusic.bearer,
    MUSIC_USER_TOKEN: config.appleMusic.musicUserToken
};

const ServiceRoutes = {
    AUTH_TOKEN: `${OPEN_API}/api/token/`,
    CLIENT_TOKEN: "https://clienttoken.spotify.com/v1/clienttoken",
    SERVER_TIME: `${OPEN_API}/api/server-time/`,
    ME: `${BASE_API}/me`,
    SEARCH: `${BASE_API}/search/`,
    TRACK_DETAILS: `${BASE_API}/tracks/`,
    TRACK_AUDIO_FEAT: `${BASE_API}/audio-features/`,
    ALBUM_DETAILS: (id, limit = 300) => `${API_PARTNER}?operationName=getAlbum&variables=${encodeURIComponent(JSON.stringify({uri: `spotify:album:${id}`, locale: "", offset: 0, limit}))}&extensions=${encodeURIComponent(JSON.stringify({persistedQuery: {version: 1, sha256Hash: "46ae954ef2d2fe7732b4b2b4022157b2e18b7ea84f70591ceb164e4de1b5d5d3"}}))}`,
    ARTIST_DETAILS: `${BASE_API}/artists/`,
    PLAYLIST_DETAILS: (id, limit = 300) => `${API_PARTNER}?operationName=fetchPlaylist&variables=${encodeURIComponent(JSON.stringify({uri: `spotify:playlist:${id}`, offset: 0, limit}))}&extensions=${encodeURIComponent(JSON.stringify({persistedQuery: {version: 1, sha256Hash: "e578eda4f77aae54294a48eac85e2a42ddb203faf6ea12b3fddaec5aa32918a3"}}))}`,
    METADATA_TRACK: `${SP_CLIENT}/metadata/4/track/`,
    FILE_URL_RESOLVE: `${SP_CLIENT}/storage-resolve/files/audio/interactive/`,
    LYRICS_FETCH: `${SP_CLIENT}/color-lyrics/v2/track/`,
    WIDEVINE_LICENSE: `${SP_CLIENT}/widevine-license/v1/`,
    MANIFEST_PLAYBACK: `https://gue1-spclient.spotify.com/track-playback/v1/media/`,
    SEEKTABLE_CDN: "https://seektables.scdn.co/seektable/",
    TRACK_OPERATION: (id) => `${API_PARTNER}?operationName=getTrack&variables=${encodeURIComponent(`{"uri":"spotify:track:${id}"}`)}&extensions=${encodeURIComponent(`{"persistedQuery":{"version":1,"sha256Hash":"d208301e63ccb8504831114cb8db1201636a016187d7c832c8c00933e2cd64c6"}}`)}`,
    PROFILE_ATTRIBUTES: `${API_PARTNER}?operationName=profileAttributes&variables=${encodeURIComponent(`{}`)}&extensions=${encodeURIComponent(`{"persistedQuery":{"version":1,"sha256Hash":"53bcb064f6cd18c23f752bc324a791194d20df612d8e1239c735144ab0399ced"}}`)}`,
    PRODUCT_STATE: `${SP_CLIENT}/melody/v1/product_state`
};

const AllowedFormats = {
    "AAC_LOW": "mp4_low",
    "AAC_HIGH": "mp4_high",
    "AAC_DUAL": "mp4_high_dual",
    "MP4_128": "mp4_low",
    "MP4_256": "mp4_high"
};

const base62 = {
    encode: (gid) => {
    	const charset = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
    	const base = BigInt(62);
    	let num = BigInt('0x' + gid);
    	if (num === 0n) return '0';
    	let result = '';
    	while (num > 0) {
    		result = charset[Number(num % base)] + result;
    		num /= base;
    	}
    	return result;
    },
    decode: (id) => {
    	const charset = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
    	const base = BigInt(62);
    	const value = id.split('').reverse().reduce((prev, char, i) => prev + BigInt(charset.indexOf(char)) * base ** BigInt(i), BigInt(0)).toString(16);
    	return value.padStart(32, '0');
    }
};

class LibError extends Error {
    constructor(msg) { super(`[GreenLoader] ${msg}`); }
}
class AuthError extends LibError {
    constructor(msg) { super(`Authentication Failure: ${msg}`); }
}
class NetworkError extends LibError {
    constructor(status, detail) { super(`HTTP ${status}: ${detail}`); }
}
class FormatError extends LibError {
    constructor() { super("Requested audio format is not supported or requires Premium."); }
}

class M4ADecryptTransform extends Transform {
  key;
  chunks;

  constructor(keyHex, options = {}) {
    super(options);
    this.key = Buffer.from(keyHex.replace(/[-\s]/g, ""), "hex");
    this.chunks = [];
  }

  _transform(chunk, encoding, callback) {
    this.chunks.push(chunk);
    callback();
  }

  _flush(callback) {
    try {
      const input = Buffer.concat(this.chunks);
      this.chunks = [];

      const output = this.processFile(input);
      this.push(output);
      callback();
    } catch (err) {
      callback(err instanceof Error ? err : new Error(String(err)));
    }
  }

  processFile(input) {
    const boxes = this.parseTopLevelBoxes(input);

    let ftyp = null;
    let moov = null;
    const fragments = [];

    for (const box of boxes) {
      if (box.type === "ftyp") {
        ftyp = box.data;
      } else if (box.type === "moov") {
        moov = box.data;
      } else if (box.type === "moof") {
        fragments.push({ moof: box.data, mdat: null });
      } else if (box.type === "mdat") {
        if (fragments.length > 0) {
          const last = fragments[fragments.length - 1];
          if (!last.mdat) {
            last.mdat = box.data;
          }
        }
      }
    }

    if (!ftyp || !moov) {
      throw new Error("Invalid MP4: missing ftyp or moov");
    }

    const samples = [];
    for (let i = 0; i < fragments.length; i++) {
      const frag = fragments[i];
      if (frag.moof && frag.mdat) {
        const decrypted = this.decryptFragment(frag, i);
        samples.push(...decrypted);
      }
    }

    if (samples.length === 0) {
      throw new Error("No samples decrypted!");
    }

    const mediaTimescale = this.getMediaTimescale(moov);
    const mvhdTimescale = this.getMvhdTimescale(moov);
    const totalDuration = samples.reduce((sum, s) => sum + s.duration, 0);
    const durationInMvhdUnits = Math.round(
      (totalDuration / mediaTimescale) * mvhdTimescale
    );

    const mdat = this.buildMdat(samples);

    const newMoov = this.rebuildMoov(
      moov,
      samples,
      totalDuration,
      durationInMvhdUnits
    );

    const mdatDataOffset = ftyp.length + newMoov.length + 8;
    this.fixStco(newMoov, mdatDataOffset);

    return Buffer.concat([ftyp, newMoov, mdat]);
  }

  getMediaTimescale(moov) {
    const mdhd = this.findBoxDeep(moov, "mdhd");
    if (mdhd) {
      const version = moov[mdhd.offset + 8];
      if (version === 1) {
        return moov.readUInt32BE(mdhd.offset + 28);
      } else {
        return moov.readUInt32BE(mdhd.offset + 20);
      }
    }
    return 44100;
  }

  getMvhdTimescale(moov) {
    const mvhd = this.findBoxDeep(moov, "mvhd");
    if (mvhd) {
      const version = moov[mvhd.offset + 8];
      if (version === 1) {
        return moov.readUInt32BE(mvhd.offset + 28);
      } else {
        return moov.readUInt32BE(mvhd.offset + 20);
      }
    }
    return 1000;
  }

  parseTopLevelBoxes(data) {
    const boxes = [];
    let offset = 0;

    while (offset < data.length - 8) {
      let size = data.readUInt32BE(offset);
      const type = data.subarray(offset + 4, offset + 8).toString("ascii");

      if (size === 1 && offset + 16 <= data.length) {
        size = Number(data.readBigUInt64BE(offset + 8));
      } else if (size === 0) {
        size = data.length - offset;
      }

      if (size < 8 || offset + size > data.length) break;

      boxes.push({
        type,
        offset,
        data: data.subarray(offset, offset + size),
      });

      offset += size;
    }

    return boxes;
  }

  decryptFragment(frag, fragIndex) {
    const { moof, mdat } = frag;

    const senc = this.findBoxDeep(moof, "senc");
    const trun = this.findBoxDeep(moof, "trun");
    const tfhd = this.findBoxDeep(moof, "tfhd");

    if (!trun) return [];

    const trunData = this.parseTrun(moof, trun);
    const defaults = tfhd ? this.parseTfhd(moof, tfhd) : {};

    const mdatHeaderSize = 8;
    const mdatPayload = mdat.subarray(mdatHeaderSize);

    let sampleOffset = trunData.dataOffset - moof.length - mdatHeaderSize;

    if (!senc) {
      const samples = [];
      for (const ts of trunData.samples) {
        const size = ts.size ?? defaults.defaultSampleSize ?? 0;
        const duration = ts.duration ?? defaults.defaultSampleDuration ?? 1024;

        if (size === 0) continue;
        if (sampleOffset < 0) {
          sampleOffset += size;
          continue;
        }
        if (sampleOffset + size > mdatPayload.length) break;

        samples.push({
          data: Buffer.from(
            mdatPayload.subarray(sampleOffset, sampleOffset + size)
          ),
          duration,
        });
        sampleOffset += size;
      }
      return samples;
    }

    const sencData = this.parseSenc(moof, senc);
    const samples = [];

    for (let i = 0; i < trunData.samples.length && i < sencData.length; i++) {
      const ts = trunData.samples[i];
      const se = sencData[i];

      const size = ts.size ?? defaults.defaultSampleSize ?? 0;
      const duration = ts.duration ?? defaults.defaultSampleDuration ?? 1024;

      if (size === 0) continue;
      if (sampleOffset < 0) {
        sampleOffset += size;
        continue;
      }
      if (sampleOffset + size > mdatPayload.length) break;

      const encrypted = mdatPayload.subarray(
        sampleOffset,
        sampleOffset + size
      );
      let decrypted;

      if (se.subsamples && se.subsamples.length > 0) {
        decrypted = this.decryptSubsamples(encrypted, se);
      } else {
        decrypted = this.decryptCTR(encrypted, se.iv);
      }

      samples.push({ data: decrypted, duration });
      sampleOffset += size;
    }

    return samples;
  }

  decryptSubsamples(data, senc) {
    const result = Buffer.from(data);
    let pos = 0;
    const parts = [];
    const positions = [];

    for (const sub of senc.subsamples) {
      pos += sub.clearBytes;
      if (sub.protectedBytes > 0 && pos + sub.protectedBytes <= data.length) {
        parts.push(data.subarray(pos, pos + sub.protectedBytes));
        positions.push({ offset: pos, size: sub.protectedBytes });
        pos += sub.protectedBytes;
      }
    }

    if (parts.length > 0) {
      const allEnc = Buffer.concat(parts);
      const allDec = this.decryptCTR(allEnc, senc.iv);

      let off = 0;
      for (const p of positions) {
        allDec.copy(result, p.offset, off, off + p.size);
        off += p.size;
      }
    }

    return result;
  }

  rebuildMoov(moov, samples, mediaDuration, mvhdDuration) {
    const children = this.parseChildBoxes(moov, 8);
    const newChildren = [];

    for (const child of children) {
      if (child.type === "mvhd") {
        newChildren.push(this.rebuildMvhd(child.data, mvhdDuration));
      } else if (child.type === "trak") {
        newChildren.push(
          this.rebuildTrak(child.data, samples, mediaDuration, mvhdDuration)
        );
      } else if (child.type === "mvex" || child.type === "pssh") {
      } else {
        newChildren.push(Buffer.from(child.data));
      }
    }

    return this.buildBox("moov", Buffer.concat(newChildren));
  }

  rebuildMvhd(mvhd, duration) {
    const result = Buffer.from(mvhd);
    const version = result[8];

    if (version === 1) {
      result.writeBigUInt64BE(BigInt(duration), 32);
    } else {
      result.writeUInt32BE(duration >>> 0, 24);
    }

    return result;
  }

  rebuildTrak(trak, samples, mediaDuration, mvhdDuration) {
    const children = this.parseChildBoxes(trak, 8);
    const newChildren = [];

    for (const child of children) {
      if (child.type === "tkhd") {
        newChildren.push(this.rebuildTkhd(child.data, mvhdDuration));
      } else if (child.type === "edts") {
        newChildren.push(this.rebuildEdts(child.data, mvhdDuration));
      } else if (child.type === "mdia") {
        newChildren.push(
          this.rebuildMdia(child.data, samples, mediaDuration)
        );
      } else {
        newChildren.push(Buffer.from(child.data));
      }
    }

    return this.buildBox("trak", Buffer.concat(newChildren));
  }

  rebuildTkhd(tkhd, duration) {
    const result = Buffer.from(tkhd);
    const version = result[8];

    if (version === 1) {
      result.writeBigUInt64BE(BigInt(duration), 36);
    } else {
      result.writeUInt32BE(duration >>> 0, 28);
    }

    return result;
  }

  rebuildEdts(edts, duration) {
    const children = this.parseChildBoxes(edts, 8);
    const newChildren = [];

    for (const child of children) {
      if (child.type === "elst") {
        newChildren.push(this.rebuildElst(child.data, duration));
      } else {
        newChildren.push(Buffer.from(child.data));
      }
    }

    return this.buildBox("edts", Buffer.concat(newChildren));
  }

  rebuildElst(elst, duration) {
    const result = Buffer.from(elst);
    const version = result[8];
    const entryCount = result.readUInt32BE(12);

    if (entryCount > 0) {
      if (version === 1) {
        result.writeBigUInt64BE(BigInt(duration), 16);
      } else {
        result.writeUInt32BE(duration >>> 0, 16);
      }
    }

    return result;
  }

  rebuildMdia(mdia, samples, mediaDuration) {
    const children = this.parseChildBoxes(mdia, 8);
    const newChildren = [];

    for (const child of children) {
      if (child.type === "mdhd") {
        newChildren.push(this.rebuildMdhd(child.data, mediaDuration));
      } else if (child.type === "minf") {
        newChildren.push(this.rebuildMinf(child.data, samples));
      } else {
        newChildren.push(Buffer.from(child.data));
      }
    }

    return this.buildBox("mdia", Buffer.concat(newChildren));
  }

  rebuildMdhd(mdhd, duration) {
    const result = Buffer.from(mdhd);
    const version = result[8];

    if (version === 1) {
      result.writeBigUInt64BE(BigInt(duration), 32);
    } else {
      result.writeUInt32BE(duration >>> 0, 24);
    }

    return result;
  }

  rebuildMinf(minf, samples) {
    const children = this.parseChildBoxes(minf, 8);
    const newChildren = [];

    for (const child of children) {
      if (child.type === "stbl") {
        newChildren.push(this.rebuildStbl(child.data, samples));
      } else {
        newChildren.push(Buffer.from(child.data));
      }
    }

    return this.buildBox("minf", Buffer.concat(newChildren));
  }

  rebuildStbl(stbl, samples) {
    const children = this.parseChildBoxes(stbl, 8);
    const newChildren = [];

    for (const child of children) {
      if (child.type === "stsd") {
        newChildren.push(this.cleanStsd(child.data));
        break;
      }
    }

    newChildren.push(this.buildStts(samples));
    newChildren.push(this.buildStsc(samples));
    newChildren.push(this.buildStsz(samples));
    newChildren.push(this.buildStco());

    return this.buildBox("stbl", Buffer.concat(newChildren));
  }

  parseChildBoxes(parent, headerSize) {
    const boxes = [];
    let offset = headerSize;
    const end = parent.length;

    while (offset < end - 8) {
      const size = parent.readUInt32BE(offset);
      const type = parent.subarray(offset + 4, offset + 8).toString("ascii");

      if (size < 8 || offset + size > end) break;

      boxes.push({
        type,
        data: parent.subarray(offset, offset + size),
      });

      offset += size;
    }

    return boxes;
  }

  cleanStsd(stsd) {
    const entryCount = stsd.readUInt32BE(12);
    let offset = 16;

    const newEntries = [];

    for (let i = 0; i < entryCount && offset < stsd.length - 8; i++) {
      const entrySize = stsd.readUInt32BE(offset);
      const entryType = stsd.subarray(offset + 4, offset + 8).toString("ascii");

      if (entrySize < 8 || offset + entrySize > stsd.length) break;

      let entryData = Buffer.from(stsd.subarray(offset, offset + entrySize));

      if (entryType === "enca") {
        entryData.write("mp4a", 4, "ascii");

        entryData = this.removeSinfFromEntry(entryData);
      }

      newEntries.push(entryData);
      offset += entrySize;
    }

    const header = Buffer.alloc(16);
    header.writeUInt32BE(0, 0);
    header.write("stsd", 4, "ascii");
    header.writeUInt32BE(0, 8);
    header.writeUInt32BE(newEntries.length, 12);

    const content = Buffer.concat([header, ...newEntries]);
    content.writeUInt32BE(content.length, 0);

    return content;
  }

  removeSinfFromEntry(entry) {
    const baseSize = 36;
    if (entry.length <= baseSize) return entry;

    const childBoxes = [];
    let offset = baseSize;

    while (offset < entry.length - 8) {
      const boxSize = entry.readUInt32BE(offset);
      const boxType = entry.subarray(offset + 4, offset + 8).toString("ascii");

      if (boxSize < 8 || offset + boxSize > entry.length) break;

      if (boxType !== "sinf" && boxType !== "schi") {
        childBoxes.push(entry.subarray(offset, offset + boxSize));
      }

      offset += boxSize;
    }

    const baseData = entry.subarray(0, baseSize);
    const newEntry = Buffer.concat([baseData, ...childBoxes]);

    const result = Buffer.alloc(newEntry.length);
    newEntry.copy(result);
    result.writeUInt32BE(result.length, 0);

    return result;
  }

  buildStts(samples) {
    const entries = [];
    if (samples.length > 0) {
      let count = 1;
      let dur = samples[0].duration;

      for (let i = 1; i < samples.length; i++) {
        if (samples[i].duration === dur) {
          count++;
        } else {
          entries.push({ count, duration: dur });
          count = 1;
          dur = samples[i].duration;
        }
      }
      entries.push({ count, duration: dur });
    }

    const payload = Buffer.alloc(8 + entries.length * 8);
    payload.writeUInt32BE(0, 0);
    payload.writeUInt32BE(entries.length, 4);

    let off = 8;
    for (const e of entries) {
      payload.writeUInt32BE(e.count, off);
      payload.writeUInt32BE(e.duration, off + 4);
      off += 8;
    }

    return this.buildBox("stts", payload);
  }

  buildStsc(samples) {
    const payload = Buffer.alloc(20);
    payload.writeUInt32BE(0, 0);
    payload.writeUInt32BE(1, 4);
    payload.writeUInt32BE(1, 8);
    payload.writeUInt32BE(samples.length, 12);
    payload.writeUInt32BE(1, 16);

    return this.buildBox("stsc", payload);
  }

  buildStsz(samples) {
    const payload = Buffer.alloc(12 + samples.length * 4);
    payload.writeUInt32BE(0, 0);
    payload.writeUInt32BE(0, 4);
    payload.writeUInt32BE(samples.length, 8);

    let off = 12;
    for (const s of samples) {
      payload.writeUInt32BE(s.data.length, off);
      off += 4;
    }

    return this.buildBox("stsz", payload);
  }

  buildStco() {
    const payload = Buffer.alloc(12);
    payload.writeUInt32BE(0, 0);
    payload.writeUInt32BE(1, 4);
    payload.writeUInt32BE(0, 8);

    return this.buildBox("stco", payload);
  }

  fixStco(moov, mdatOffset) {
    const stco = this.findBoxDeep(moov, "stco");
    if (stco) {
      moov.writeUInt32BE(mdatOffset, stco.offset + 16);
    }

    const co64 = this.findBoxDeep(moov, "co64");
    if (co64) {
      moov.writeBigUInt64BE(BigInt(mdatOffset), co64.offset + 16);
    }
  }

  buildMdat(samples) {
    const totalSize = samples.reduce((sum, s) => sum + s.data.length, 0);
    const header = Buffer.alloc(8);
    header.writeUInt32BE(8 + totalSize, 0);
    header.write("mdat", 4, "ascii");

    return Buffer.concat([header, ...samples.map((s) => s.data)]);
  }

  buildBox(type, payload) {
    const box = Buffer.alloc(8 + payload.length);
    box.writeUInt32BE(box.length, 0);
    box.write(type, 4, "ascii");
    payload.copy(box, 8);
    return box;
  }

  findBoxDeep(data, targetType) {
    const search = (start, end) => {
      let offset = start;
      while (offset < end - 8) {
        const size = data.readUInt32BE(offset);
        const type = data.subarray(offset + 4, offset + 8).toString("ascii");

        if (size < 8 || offset + size > end) break;

        if (type === targetType) {
          return { offset, size };
        }

        const containerBoxes = [
          "moov", "trak", "mdia", "minf", "stbl", "dinf",
          "edts", "moof", "traf", "mvex", "sinf", "schi",
          "udta", "meta", "ilst"
        ];

        if (containerBoxes.includes(type) && size > 8) {
          const found = search(offset + 8, offset + size);
          if (found) return found;
        }

        offset += size;
      }
      return null;
    };

    return search(8, data.length);
  }

  parseSenc(data, senc) {
    const samples = [];
    let offset = senc.offset + 8;

    const flags = data.readUInt32BE(offset) & 0xffffff;
    offset += 4;

    const count = data.readUInt32BE(offset);
    offset += 4;

    for (let i = 0; i < count && offset + 8 <= data.length; i++) {
      const iv = Buffer.alloc(16, 0);
      data.copy(iv, 0, offset, offset + 8);
      offset += 8;

      const sample = { iv, subsamples: [] };

      if (flags & 0x02) {
        if (offset + 2 > data.length) break;
        const subCount = data.readUInt16BE(offset);
        offset += 2;

        for (let j = 0; j < subCount && offset + 6 <= data.length; j++) {
          sample.subsamples.push({
            clearBytes: data.readUInt16BE(offset),
            protectedBytes: data.readUInt32BE(offset + 2),
          });
          offset += 6;
        }
      }

      samples.push(sample);
    }

    return samples;
  }

  parseTrun(data, trun) {
    let offset = trun.offset + 8;
    const vf = data.readUInt32BE(offset);
    const flags = vf & 0xffffff;
    offset += 4;

    const count = data.readUInt32BE(offset);
    offset += 4;

    let dataOffset = 0;
    if (flags & 0x001) {
      dataOffset = data.readInt32BE(offset);
      offset += 4;
    }

    if (flags & 0x004) offset += 4;

    const samples = [];
    for (let i = 0; i < count; i++) {
      const s = {};
      if (flags & 0x100) {
        s.duration = data.readUInt32BE(offset);
        offset += 4;
      }
      if (flags & 0x200) {
        s.size = data.readUInt32BE(offset);
        offset += 4;
      }
      if (flags & 0x400) offset += 4;
      if (flags & 0x800) offset += 4;
      samples.push(s);
    }

    return { samples, dataOffset };
  }

  parseTfhd(data, tfhd) {
    let offset = tfhd.offset + 8;
    const flags = data.readUInt32BE(offset) & 0xffffff;
    offset += 4 + 4;

    const result = {};
    if (flags & 0x000001) offset += 8;
    if (flags & 0x000002) offset += 4;
    if (flags & 0x000008) {
      result.defaultSampleDuration = data.readUInt32BE(offset);
      offset += 4;
    }
    if (flags & 0x000010) {
      result.defaultSampleSize = data.readUInt32BE(offset);
      offset += 4;
    }

    return result;
  }

  decryptCTR(encrypted, iv) {
    const decipher = createDecipheriv("aes-128-ctr", this.key, iv);
    decipher.setAutoPadding(false);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]);
  }
}

const Utils = {
    isUrl: (s) => /^https?:\/\/(?:open\.spotify\.com\/(?:track|playlist|album|artist)|spoti\.fi\/)/.test(s),
    
    extractId: (input) => {
        if (!Utils.isUrl(input)) return input;
        const match = input.match(/(?:track|playlist|album|artist)\/([a-zA-Z0-9]+)/);
        if (match) return match[1];
        throw new LibError("Invalid Spotify URL format.");
    },

    gidToHex: (id) => base62.decode(id),
    hexToGid: (gid) => base62.encode(gid),

    parseType: (url) => {
        if (url.includes("/track/")) return "track";
        if (url.includes("/album/")) return "album";
        if (url.includes("/playlist/")) return "playlist";
        if (url.includes("/artist/")) return "artist";
        return "unknown";
    },

    sanitizeFilename: (name) => {
        return name.replace(/[<>:"/\\|?*]/g, '_').replace(/\s+/g, ' ').trim();
    },

    formatFilename: (template, data) => {
        return template
            .replace(/{artist}/g, data.artist || 'Unknown Artist')
            .replace(/{albumArtist}/g, data.albumArtist || data.artist || 'Unknown Artist')
            .replace(/{title}/g, data.title || 'Unknown Title')
            .replace(/{album}/g, data.album || 'Unknown Album')
            .replace(/{trackNumber}/g, String(data.trackNumber || 0).padStart(2, '0'))
            .replace(/{discNumber}/g, String(data.discNumber || 1))
            .replace(/{year}/g, data.year || 'Unknown')
            .replace(/{playlistName}/g, data.playlistName || 'Playlist')
            .replace(/{index}/g, String(data.index || 0).padStart(3, '0'));
    }
};

const DRM_DEVICE = {
    type: "Android",
    level: 3,
    privateKey: Buffer.from("MIIEowIBAAKCAQEAorWxDuAqYz7X9nn5mggjmcm9+xGWvBgmdNuSfOU/mRJjyqpoBy89PqgS5c65d8VmEWWCzBsPurpYfXe4SNqhHb97/L2fB8TzgZlgFYBPIAiBTXqQDWILeUZUG2up+jxrky5Aq72HbzdtJ7yR6xAuUu+AeP6yzcffMJYCej1f9TQgXWuSfJ9PqZI7buRqiKkkIKIjjfmTUS36Fz/L9hKlIhPy7ToiukFJseZvX/di/DRpdnTNyJCsNkSX3TtM+V4CzhWcF5rTBXTJ6lEFHfmruzn/piz2HdoM+fq8GGg54by6a/TWa0BMul67bAraIrE+Tmi46PfoT1Dfu9O0u+qsrQIDAQABAoIBAB2LqaGeYgQQis3Ge2UVekV4RUe8e2cfaYhJwNFuHXzRwo4wIGDBmrjwczIItlQB49Vf3f7rIRGSufPak/uiu6P3u+96jVCvWlpbu/9bg8K42KX1jgfoGFZGx4oNJFn8s7oPqY2mBlxTL76J9uM81nSX6ffOpDBKzYP4kW2aDH0tVewqOvSrYfRBbG1LjgyTg++d399+GtwliUuRmh2+d2bX/GB/Pwc0Kq/U+IDs7vI3ZlUnzsRJN4bgjg9JKRaLZ/uRtbq4xFVwv+/P7pxyejHcteqTxu+DTBWHYxSFZU/KlXn0P8eUg2YScfUUBRBCroAN4am/yA1Sg1ggJTyZ518CgYEA47nSvWO5qkSc8JPvVR2ql6KrK43AdpmwiWe2HmrbHF/qe3DSiHutzjkzfXyhnQY/8ELahqbOKKtnqw/O6kLVD/ErCqAosoSdy9jqqeapcfAMLMyrrsMhfLPWjm3UQ71EqWdRsz7bDqeZsjuWDx1ImM5yC5KSZbjEYnuX55+y/iMCgYEAtulbLWIom/2j3d9QWbQ6woFNmLp4zP0t7GWwunnE5+4n5EKfImoiEzGLsIbmj4ArxKnWtLXhBX4a04eUtkVUaqE/2w9BA7oXZrBUwupzPmaPX4psf4akkPzUfyeVPrrLhq+xhhD+eITOepk1O9KMwk9I/2meUOeSOrOUXitIju8CgYEAvUuBBxc3hXalckG2Z21SmduJJ5ocSzn0CjPgqiYu3sZINrYQ+4y7bDoWOBB6kvlX+tLHrbhIlHvun75zRD2ruCXDnoCFc+dS99jnL7XiUii1JiQ37fycAHnJNvnKwUg6JAsTWck89FCTLRnk4cl4yDSLjl0XPmE5NZgBLHOOqTsCgYB1z/BuVt8ZOlGlwwSaAsAmL+qvCMxuHFTMAuPF+FCfooIHP/IH1JyGCE+VMA6pN0D5tvsYAl4hj4vv21Ap5pXs6Fec3UJfCCmydrjhouj/tEd8nkgsC6lLyc2E6RX0BZS598g8Ng3xynjD9pKXKZKIRVEbUggqzD0fmjNiRDbD+QKBgHl9oQhljvZQmPBfmuBQD6vVilNlV8TTH8xzbyQMSmqm7lAtxDdteU+fZBJkYYCBs5sIPObJEGv1B0959sFAFySGehIUz9BOgpZIcX3wC337Kf8wxR4CFma91v2okQ7GduT3exLZz/s5/AXgdOH9rcsJW0oD8f5dSSUeU3ssYLRs", "base64"),
    clientId: Buffer.from("CAESgQoKwQIIAhIgHhmfOepfuYUS/JtV+BILHr91bV4fMkCNBQyCLIwYtIgYk4jZtAYijgIwggEKAoIBAQCitbEO4CpjPtf2efmaCCOZyb37EZa8GCZ025J85T+ZEmPKqmgHLz0+qBLlzrl3xWYRZYLMGw+6ulh9d7hI2qEdv3v8vZ8HxPOBmWAVgE8gCIFNepANYgt5RlQba6n6PGuTLkCrvYdvN20nvJHrEC5S74B4/rLNx98wlgJ6PV/1NCBda5J8n0+pkjtu5GqIqSQgoiON+ZNRLfoXP8v2EqUiE/LtOiK6QUmx5m9f92L8NGl2dM3IkKw2RJfdO0z5XgLOFZwXmtMFdMnqUQUd+au7Of+mLPYd2gz5+rwYaDnhvLpr9NZrQEy6XrtsCtoisT5OaLjo9+hPUN+707S76qytAgMBAAEovrABSAESgAIhF578tNPGXwx+pEode2Rfx8Dd7hRtzevFxQx0ZfBAT/rlcrxAvqTaGNJrhOWNXg9hEaQylRkaBaBKNqQfgQbixeWKmYIP4OcPCzjTpAd6/KDioNjn2C9WC0K7bdOXzMPMEqX619uEfXgRm3BnX6So4RXU0hAfRL+lP0A6VSRW/wFfkBIPIrgx/H9heNvixwtJytLn43E04g6lSxp0PAQVuPtPFB8XwjKEs2ZrZ5F8/IQvEe0DBxfMYHRY3wflwkGP/r7GtIC/CfXVEu/8xhl3kdkqSu2hxKIxilSF4vH/Usiswvt8adGH/tmEqCfk0ApjnUiLncS+D+DVkAsPO2wgGrcFCrECCAESELPB8LP7AzT9sedQTCPGhqEYgOTthAYijgIwggEKAoIBAQC4JMsVyAp3eu5PdovTOX228YWvSxS1Xxnl4nx7vo+HU47IWhoK7nuB6pPJc4tqiJ9Jzw1MAsCXtyLGmH0bDTnpcB00kRwJ8y7VS00/4qyt/xq5z9pDDnoo0+lxNWppNI9rhcAM7iYHEeJnvOuyXjmcBuV/y+cGmi6WlYVKotGG8Td0apeUpyhRY18Nkn3Tklm0QQrxvUbzMJ/N7a01iF7jOXlkcBO/iAMG238+IOjt2LbbzI4chF3+HlqJvvXPaEoteMs42PwYmjwVpTvMNHIO+fwGcbcVhbWtI5iM+iNR4I+QpBpQHjyh9ZkfhGsv9AYa2TI6NRrE8dtBK2vwxn9lAgMBAAEovrABSAESgAOKnrB667x7/RMmfjs1yMRnAPQ/I6zwaB3oHbYDK2XSTmVEysuqfCvkW8O4hvd5nq1cFR5BLerVF04CiSAL+2rcfeG+grTm0DuOKLwe2yE6cBmrRfbWDI6BOkDlT1a7QNV9Yt/sPl/QwbI4FUlDH6AvhuVSA4oECBuX2QPsn+mBylHEmeeZSENsxG7T5U2H45FTHqtuLArWm9LJVGglKKLzKQ0/37Z/ujnEscDcLKmcqT3o0qPiyYgXGxI34MXEjeHu7B8NzOsTf7eJWctOkHOgL3AbeH/X+mnAm+Cvtazsj62HFmsZM6iX+/6GnGq7QnRWkGcMF5eSHQX2T+pmSRzW3Wy2c/k4v7h5lYYARCsA4AbuvslUiLwUIXWP0/Uhdc3Sg1XTfUVeQc9/WW/8uwuhay6DU4K585joBSP5nQvtO0lKgVJBePUPeq4GkRSsHdf81xB2hFkzE+FdXCbkW5hemxPJHlac/PyDq9ouGNLm9bOMsKw5JacslLrhu/1KjJIaLAoQYXBwbGljYXRpb25fbmFtZRIYY29tLmJpdG1vdmluLmRlbW8ucGxheWVyGk4KHnBhY2thZ2VfY2VydGlmaWNhdGVfaGFzaF9ieXRlcxIsT2FVZ2ZOWGdLZExQUXB4dGJtdUJab2JiaThMU09lcVZkRmFyR1VTYVZnWT0aFgoMY29tcGFueV9uYW1lEgZYaWFvbWkaFQoKbW9kZWxfbmFtZRIHUmVkbWkgNxoeChFhcmNoaXRlY3R1cmVfbmFtZRIJYXJtNjQtdjhhGhYKC2RldmljZV9uYW1lEgdvbmNsaXRlGiEKDHByb2R1Y3RfbmFtZRIRYWZ0ZXJsaWZlX29uY2xpdGUaUgoKYnVpbGRfaW5mbxJEeGlhb21pL29uYy9vbmM6OS9QS1ExLjE4MTAyMS4wMDEvVjExLjAuMy4wLlBGTE1JWE06dXNlci9yZWxlYXNlLWtleXMaHgoUd2lkZXZpbmVfY2RtX3ZlcnNpb24SBjE2LjAuMBokCh9vZW1fY3J5cHRvX3NlY3VyaXR5X3BhdGNoX2xldmVsEgEwGlAKHG9lbV9jcnlwdG9fYnVpbGRfaW5mb3JtYXRpb24SME9FTUNyeXB0byBMZXZlbDMgQ29kZSAyMjU5MCBNYXkgMjggMjAyMSAxOTozNzoyNTIUCAEQASAAKBAwAEAASABQAVgAYAE=", "base64")
};

const Mapper = {
    toArtist: (d) => ({
        id: d.id,
        name: d.name,
        popularity: d.popularity || 0,
        genres: d.genres || [],
        uri: d.uri
    }),
    toAlbum: (d) => ({
        id: d.data.albumUnion.uri.split(':')[2],
        name: d.data.albumUnion.name,
        date: d.data.albumUnion.date.isoString.split('T')[0],
        artists: d.data.albumUnion.artists.items.map(a => ({
            id: a.id,
            name: a.profile.name,
            popularity: 0,
            genres: [],
            uri: a.uri
        })),
        total: d.data.albumUnion.tracks.totalCount,
        cover: d.data.albumUnion.coverArt.sources[0].url,
        type: d.data.albumUnion.type,
        tracks: d.data.albumUnion.tracks.items.map(item => ({
            id: item.track.uri.split(':')[2],
            name: item.track.name,
            duration: item.track.duration.totalMilliseconds,
            number: item.track.trackNumber,
            disc: item.track.discNumber,
            explicit: item.track.contentRating?.label === 'EXPLICIT',
            isrc: null
        }))
    }),
    toPlaylist: (d) => ({
        id: d.data.playlistV2.uri.split(':')[2],
        name: d.data.playlistV2.name,
        description: d.data.playlistV2.description,
        owner: d.data.playlistV2.ownerV2.data.name,
        tracks: d.data.playlistV2.content.items.map((item, index) => ({
            id: item.item.data.uri.split(':')[2],
            name: item.item.data.name,
            duration: item.item.data.trackDuration.totalMilliseconds,
            number: item.item.data.trackNumber,
            disc: item.item.data.discNumber,
            explicit: item.item.data.contentRating?.label === 'EXPLICIT',
            album: {
                id: item.item.data.albumOfTrack.uri.split(':')[2],
                name: item.item.data.albumOfTrack.name,
                cover: item.item.data.albumOfTrack.coverArt.sources[0]?.url
            },
            artists: item.item.data.artists.items.map(a => ({
                id: a.uri.split(':')[2],
                name: a.profile.name,
                popularity: 0,
                genres: [],
                uri: a.uri
            }))
        }))
    }),
    toTrackBasic: (d) => ({
        id: d.id,
        name: d.name,
        duration: d.duration_ms,
        number: d.track_number,
        disc: d.disc_number,
        explicit: d.explicit,
        isrc: d.external_ids.isrc
    }),
    toTrackExtended: (d) => ({
        ...Mapper.toTrackBasic(d),
        popularity: d.popularity,
        album: Mapper.toAlbum(d.album),
        artists: d.artists.map(Mapper.toArtist)
    }),
    toMetadataTrack: (d, d2) => ({
        id: Utils.hexToGid(d.gid),
        name: d.name,
        duration: d.duration,
        number: d.number,
        disc: d.disc_number,
        explicit: d2.data.trackUnion?.contentRating?.label === "EXPLICIT",
        isrc: d.external_id[0].id,
        popularity: d.popularity,
        album: {
            id: Utils.hexToGid(d.album.gid),
            name: d.album.name,
            date: d2.data.trackUnion?.albumOfTrack?.date?.isoString.split("T")[0],
            copyright: `© ${d2.data.trackUnion?.albumOfTrack?.copyright?.items.filter(i => i.type === "C")?.[0]?.text ?? d2.data.trackUnion?.albumOfTrack?.copyright?.items.filter(i => i.type === "P")?.[0]?.text?.replace("(P) ", "")}`,
            artists: d.album.artist.map(item => ({
                id: Utils.hexToGid(item.gid),
                name: item.name,
                popularity: 0,
                genres: [],
                uri: `spotify:artist:${Utils.hexToGid(item.gid)}`
            })),
            total: d2.data.trackUnion?.albumOfTrack?.tracks?.totalCount,
            cover: `https://i.scdn.co/image/${d.album.cover_group.image.reverse()[0].file_id.replace("ab67616d0000b273", "ab67616d000082c1")}`,
            type: d2.data.trackUnion?.albumOfTrack?.type,
            tracks: []
        },
        artists: d.artist.map(item => ({
            id: Utils.hexToGid(item.gid),
            name: item.name,
            popularity: 0,
            genres: [],
            uri: `spotify:artist:${Utils.hexToGid(item.gid)}`
        }))
    }),
    toFile: (f) => ({
        id: f.file_id,
        format: f.format === "10" ? "MP4_128" : "MP4_256",
        quality: f.audio_quality
    }),
    toLrc: (l) => {
        if (l.lines.length < 1) return "";
        
        function pad(num, size = 2) {
            return num.toString().padStart(size, '0');
        }
        
        function formatMS(milliseconds) {
            const seconds = Math.floor(milliseconds / 1000);
            const minutes = Math.floor(seconds / 60);
            const remainingSeconds = seconds % 60;
            const centiseconds = Math.floor((milliseconds % 1000) / 10);
            return `${pad(minutes)}:${pad(remainingSeconds)}.${pad(centiseconds, 2)}`;
        }

        let lrc = '';
        l.lines.forEach(line => {
            lrc += `[${formatMS(parseInt(line.startTimeMs, 10))}]${line.words.trim() ?? "♪"}\n`;
        });
        
        return lrc;
    }
};

class AppleMusicMetadata {
    static async fetchBearerToken() {
        try {
            const resp1 = await undici.request("https://beta.music.apple.com");
            const body1 = await resp1.body.text();

            const regex1 = /\/assets\/index~[^/]+\.js/;
            const match1 = body1.match(regex1);
            if (!match1) {
                throw new Error("Could not find index-legacy script URL");
            }
            const indexJsUri = match1[0];

            const resp2 = await undici.request("https://beta.music.apple.com" + indexJsUri);
            const body2 = await resp2.body.text();

            const regex2 = /eyJh([^"]*)/;
            const match2 = body2.match(regex2);
            if (!match2) {
                throw new Error("Could not find token");
            }
            const token = match2[0];
            
            config.appleMusic.bearer = token;
            APPLE_MUSIC.BEARER = token;
            saveConfig();
            
            console.log('✓ Auto-fetched Apple Music bearer token');
            return token;
        } catch (err) {
            console.warn(`Failed to auto-fetch Apple Music bearer token: ${err.message}`);
            return null;
        }
    }

    static async getByISRC(isrc) {
        try {
            if (!APPLE_MUSIC.BEARER || APPLE_MUSIC.BEARER === "YOUR_APPLE_MUSIC_AUTHORIZATION_HERE") {
                await AppleMusicMetadata.fetchBearerToken();
            }

            const res = await undici.request(`${APPLE_MUSIC.CATALOG}/songs`, {
                headers: {
                    'Authorization': `Bearer ${APPLE_MUSIC.BEARER}`,
                    'Origin': 'https://music.apple.com'
                },
                query: { 'filter[isrc]': isrc }
            });
            
            const data = await res.body.json();
            if (!data.data || data.data.length === 0) return null;
            
            const songs = data.data.sort((a, b) => {
                const scoreA = (a.attributes.isMasteredForItunes ? 10 : 0) + 
                              (a.attributes.hasTimeSyncedLyrics ? 5 : 0);
                const scoreB = (b.attributes.isMasteredForItunes ? 10 : 0) + 
                              (b.attributes.hasTimeSyncedLyrics ? 5 : 0);
                return scoreB - scoreA;
            });
            
            const song = songs[0];
            const meta = await AppleMusicMetadata.getByPlayback(song.id);
            
            return await AppleMusicMetadata.mapSongData(songs[0], meta);
        } catch (error) {
            console.warn(`Apple Music metadata fetch failed: ${error.message}`);
            return null;
        }
    }
    
    static async getByPlayback(adamId) {
        try {
            if (!APPLE_MUSIC.BEARER || APPLE_MUSIC.BEARER === "YOUR_APPLE_MUSIC_AUTHORIZATION_HERE") {
                await AppleMusicMetadata.fetchBearerToken();
            }
            
            const pbRes = await undici.request(APPLE_MUSIC.PLAYBACK, {
                method: 'POST',
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:95.0) Gecko/20100101 Firefox/95.0',
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${APPLE_MUSIC.BEARER}`,
                    'x-apple-music-user-token': APPLE_MUSIC.MUSIC_USER_TOKEN,
                    'x-apple-renewal': 'true',
                    'Origin': 'https://music.apple.com',
                    'l': 'en-US',
                    'DNT': '1',
                    'Cookie': 'geo=ID; itre=0'
                },
                body: JSON.stringify({ "salableAdamId": adamId, "language": "en-US" })
            });

            const pbData = await pbRes.body.json();
            
            if (!pbData.songList || pbData.songList.length === 0) return null;
            
            const asset = pbData.songList[0].assets.find(a => a.metadata) || pbData.songList[0].assets[0];
            const meta = asset.metadata;
            
            return meta;
        } catch (error) {
            console.warn(`Apple Music metadata fetch failed: ${error.message}`);
            return null;
        }
    }
    
    static async mapSongData(song, meta) {
        const attr = song.attributes;
        return {
            title: attr.name,
            artist: attr.artistName,
            album: attr.albumName,
            albumArtist: meta.playlistArtistName || attr.artistName,
            composer: meta.composerName,
            genre: attr.genreNames?.[0],
            releaseDate: attr.releaseDate,
            year: attr.releaseDate?.split('-')[0],
            trackNumber: meta.trackNumber,
            trackTotal: meta.trackCount,
            discNumber: meta.discNumber,
            discTotal: meta.discCount,
            isrc: attr.isrc,
            copyright: meta.copyright,
            isExplicit: attr.contentRating === 'explicit',
            isMasteredForItunes: attr.isMasteredForItunes,
            hasLyrics: attr.hasLyrics,
            hasTimeSyncedLyrics: attr.hasTimeSyncedLyrics,
            artwork: attr.artwork?.url.replace('{w}x{h}', '3000x3000'),
            audioTraits: attr.audioTraits
        };
    }
}

class NetSession {
    #token = config.spotify.accessToken;
    #clientId = config.spotify.clientId;
    #clientToken = "";
    #cookie;
    #expiresAt = config.spotify.accessTokenExpiry;
    #clientExpiresAt = 0;

    constructor(cookie) {
        this.cookie = cookie;
    }

    async #doLogin() {
        const secretData = await undici.request("https://raw.githubusercontent.com/xyloflake/spot-secrets-go/refs/heads/main/secrets/secrets.json")
            .then(r => r.body.json());
        
        const { secret, version } = secretData[0];
        
        const timeRes = await undici.request(ServiceRoutes.SERVER_TIME).then(r => r.body.json());
        const time = timeRes.serverTime;
        
        const magic = Array.from(Buffer.from(secret, "ascii")).map((c, i) => c ^ (i % 33) + 9).map(String).join("");
        const key = Buffer.from(Buffer.from(magic, "utf8").reduce((acc, _, i, arr) => {
            if (i % 2 === 0) acc.push(parseInt(arr.slice(i, i+2).map(x=>x.toString(16)).join(""), 16));
            return acc;
        }, []).map(x => x.toString(16)).join(""), "hex");

        const counter = Buffer.alloc(8);
        counter.writeBigUInt64BE(BigInt(Math.floor(time / 30)));
        const hmac = createHmac("sha1", key).update(counter).digest();
        const offset = hmac[hmac.length - 1] & 0xf;
        const otp = (((hmac[offset] & 0x7f) << 24) | ((hmac[offset + 1] & 0xff) << 16) | ((hmac[offset + 2] & 0xff) << 8) | (hmac[offset + 3] & 0xff)) % 1000000;
        const finalOtp = otp.toString().padStart(6, "0");

        const req = await undici.request(ServiceRoutes.AUTH_TOKEN, {
            method: "GET",
            headers: { "Cookie": this.cookie, "Referer": OPEN_API },
            query: { reason: "transport", productType: "mobile-web-player", totp: finalOtp, totpVer: version }
        });

        const data = await req.body.json();
        if (data.isAnonymous) throw new AuthError("Cookie invalid or expired.");
        
        this.#clientId = data.clientId;
        this.#token = data.accessToken;
        this.#expiresAt = data.accessTokenExpirationTimestampMs;
        config.spotify.accessToken = data.accessToken;
        config.spotify.accessTokenExpiry = data.accessTokenExpirationTimestampMs;
        config.spotify.clientId = data.clientId;
        saveConfig();
    }

    async #refreshClientToken() {
        const payload = { client_data: { client_id: this.#clientId, client_version: "1.2.42.290.g242057a2", js_sdk_data: {} } };
        const req = await undici.request(ServiceRoutes.CLIENT_TOKEN, {
            method: "POST",
            body: JSON.stringify(payload),
            headers: { "Accept": "application/json", "Content-Type": "application/json" }
        });
        const res = await req.body.json();
        this.#clientToken = res.granted_token.token;
        this.#clientExpiresAt = Date.now() + (res.granted_token.refresh_after_seconds * 1000);
    }
    
    async ensureAuth() {
        if (Date.now() > this.#expiresAt) await this.#doLogin();
        if (Date.now() > this.#clientExpiresAt) await this.#refreshClientToken();
    }

    getHeaders() {
        return {
            "Authorization": `Bearer ${this.#token}`,
            "client-token": this.#clientToken,
            "Accept": "application/json",
            "Content-Type": "application/json",
            "Origin": OPEN_API,
            "Referer": `${OPEN_API}/`,
            "App-platform": "WebPlayer",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
        };
    }

    async get(url, params) {
        await this.ensureAuth();
        const { body, statusCode } = await undici.request(url, { headers: this.getHeaders(), query: params });
        if (statusCode !== 200) throw new NetworkError(statusCode, `${url}: ${await body.text()}`);
        return body.json();
    }
}

class LicenseManager {
    constructor(net) {
        this.net = net;
    }

    async resolveKey(psshBase64) {
        const session = new Session({
            identifierBlob: DRM_DEVICE.clientId,
            privateKey: DRM_DEVICE.privateKey
        }, Buffer.from(psshBase64, "base64"));

        const challenge = await session.createLicenseRequest();
        const response = await undici.request(`${ServiceRoutes.WIDEVINE_LICENSE}audio/license`, {
            method: "POST",
            body: challenge,
            headers: this.net.getHeaders()
        });
        
        const licData = await response.body.arrayBuffer();
        const lic = session.parseLicense(Buffer.from(licData));
        if (!lic[0]) throw new LibError("Failed to parse Widevine license.");
        
        return lic[0].key;
    }

    async getPssh(fileId) {
        const res = await undici.request(`${ServiceRoutes.SEEKTABLE_CDN}${fileId}.json`);
        const data = await res.body.json();
        return data.pssh_widevine || data.pssh;
    }
}

export class GreenSession {
    #net;
    #drm;
    #isPremium;

    constructor(options) {
        if (!options.cookie) throw new AuthError("Missing 'sp_dc' cookie.");
        this.#net = new NetSession(options.cookie);
        this.#drm = new LicenseManager(this.#net);
    }

    static async init(options) {
        const instance = new GreenSession(options);
        await instance.#net.ensureAuth();
        return instance;
    }
    
    async getMe() {
        const data = await this.#net.get(`${ServiceRoutes.PROFILE_ATTRIBUTES}`);
        return data.data.me.profile;
    }
    
    async getPlans() {
        const data = await this.#net.get(`${ServiceRoutes.PRODUCT_STATE}`, { market: "from_token" });
        this.#isPremium = data.product === "premium";
        return data;
    }

    async getTrack(urlOrId) {
        const id = Utils.extractId(urlOrId);
        const data = await this.#net.get(`${ServiceRoutes.TRACK_DETAILS}${id}`);
        return Mapper.toTrackExtended(data);
    }
    
    async getMetadataTrack(urlOrId) {
        const id = Utils.extractId(urlOrId);
        const data = await this.#net.get(`${ServiceRoutes.METADATA_TRACK}${Utils.gidToHex(id)}`);
        const data2 = await this.#net.get(`${ServiceRoutes.TRACK_OPERATION(id)}`);
        return Mapper.toMetadataTrack(data, data2);
    }
    
    async getAlbum(urlOrId) {
        const id = Utils.extractId(urlOrId);
        const data = await this.#net.get(`${ServiceRoutes.ALBUM_DETAILS(id)}`);
        return Mapper.toAlbum(data);
    }

    async getPlaylist(urlOrId) {
        const id = Utils.extractId(urlOrId);
        const data = await this.#net.get(`${ServiceRoutes.PLAYLIST_DETAILS(id)}`);
        return Mapper.toPlaylist(data);
    }

    async getLyrics(urlOrId) {
        const id = Utils.extractId(urlOrId);
        try {
            const data = await this.#net.get(`${ServiceRoutes.LYRICS_FETCH}${id}`, { 
                format: "json", 
                market: "from_token", 
                vocalRemoval: false 
            });
            return Mapper.toLrc(data.lyrics);
        } catch (error) {
            return '';
        }
    }

    async getAppleMusicMetadata(isrc) {
        if (!isrc || !config.appleMusic.enabled) return null;
        return await AppleMusicMetadata.getByISRC(isrc);
    }
    
    async #_processDownload(id, outStream, retryCount = 0) {
        try {
            await this.#net.ensureAuth();
        
            const playbackUrl = `${ServiceRoutes.MANIFEST_PLAYBACK}spotify:track:${id}`;
            const pbRes = await undici.request(playbackUrl, { 
                headers: this.#net.getHeaders(), 
                query: { manifestFileFormat: "file_ids_mp4" } 
            });
            const pbData = await pbRes.body.json();
    
            if (!pbData.media) throw new LibError("Track not available.");
            
            const mediaItems = Object.values(pbData.media)[0];
            const rawFiles = mediaItems.item.manifest.file_ids_mp4;
            if (!rawFiles) throw new FormatError();
    
            const files = rawFiles.map(Mapper.toFile);
            
            const target = this.#isPremium 
                ? files.find((f) => f.format === "MP4_256") 
                : files.find((f) => f.format === "MP4_128");
            if (!target) throw new FormatError();
    
            const storageUrl = `${ServiceRoutes.FILE_URL_RESOLVE}${target.id}?version=10000000&product=9&platform=39&alt=json`;
            const storeRes = await this.#net.get(storageUrl);
            const cdnUrl = storeRes.cdnurl[0];
    
            const pssh = await this.#drm.getPssh(target.id);
            const key = await this.#drm.resolveKey(pssh);
    
            const sourceRes = await undici.request(cdnUrl);
            if (!sourceRes.body) throw new NetworkError(sourceRes.statusCode, "Empty CDN response");
    
            const decryptor = new M4ADecryptTransform(key);
    
            pipeline(sourceRes.body, decryptor, outStream, (err) => {
                if (err) console.error("Pipeline Error:", err);
            });
        } catch (error) {
            if (retryCount < config.advanced.retryAttempts) {
                console.log(`⚠ Retry ${retryCount + 1}/${config.advanced.retryAttempts} after ${config.advanced.retryDelay}ms...`);
                await new Promise(resolve => setTimeout(resolve, config.advanced.retryDelay));
                return this.#_processDownload(id, outStream, retryCount + 1);
            }
            throw error;
        }
    }

    download(id) {
        const stream = new PassThrough();
        
        this.#_processDownload(id, stream).catch(err => {
            stream.emit("error", err);
            stream.destroy();
        });

        return stream;
    }

    async downloadTrackToFile(track, outputPath, useAppleMusic = null) {
        if (useAppleMusic === null) {
            useAppleMusic = config.appleMusic.enabled;
        }

        if (config.advanced.skipExisting && existsSync(outputPath)) {
            console.log(`⏭ Skipped (already exists): ${track.name}`);
            return outputPath;
        }

        return new Promise(async (resolve, reject) => {
            try {
                console.log(`Downloading: ${track.name}`);
                
                const stream = this.download(track.id);
                const file = createWriteStream(outputPath);
                
                stream.pipe(file);
                
                file.on("finish", async () => {
                    console.log(`Downloaded: ${track.name}`);
                    
                    try {
                        const buffer = readFileSync(outputPath);
                        const tagger = new M4ATagger();
                        
                        let metadata = {
                            title: track.name,
                            artist: track.artists.map(a => a.name).join(', '),
                            album: track.album.name,
                            albumArtist: track.artists[0].name,
                            year: track.album.date?.split("-")[0],
                            track: track.number,
                            trackTotal: track.album.total,
                            disc: track.disc,
                            isrc: track.isrc,
                            comment: config.metadata.comment
                        };

                        if (config.metadata.addDownloadDate) {
                            const date = new Date().toISOString().split('T')[0];
                            metadata.comment += ` on ${date}`;
                        }

                        Object.assign(metadata, config.metadata.customTags);
                        
                        if (useAppleMusic && track.isrc) {
                            console.log(`Fetching Apple Music metadata for ${track.name}...`);
                            const appleData = await this.getAppleMusicMetadata(track.isrc);
                            
                            if (appleData) {
                                console.log(`✓ Enhanced with Apple Music metadata`);
                                metadata = {
                                    ...metadata,
                                    composer: appleData.composer,
                                    genre: appleData.genre,
                                    copyright: appleData.copyright,
                                    compilation: false
                                };
                                
                                if (config.download.preferAppleMusicArtwork && appleData.artwork) {
                                    try {
                                        const artworkUrl = appleData.artwork.replace('3000x3000', `${config.download.coverArtSize}x${config.download.coverArtSize}`);
                                        const artRes = await undici.request(artworkUrl);
                                        metadata.cover = Buffer.from(await artRes.body.arrayBuffer());
                                    } catch (e) {
                                        console.warn(`Failed to fetch Apple Music artwork: ${e.message}`);
                                    }
                                }
                            }
                        }
                        
                        if (!metadata.cover && track.album.cover) {
                            try {
                                const spotifyCover = track.album.cover.replace('ab67616d000082c1', `ab67616d0000b273`);
                                const artRes = await undici.request(spotifyCover);
                                metadata.cover = Buffer.from(await artRes.body.arrayBuffer());
                            } catch (e) {
                                console.warn(`Failed to fetch Spotify artwork: ${e.message}`);
                            }
                        }
                        
                        if (config.download.embedLyrics) {
                            const lyrics = await this.getLyrics(track.id);
                            if (lyrics) metadata.lyrics = lyrics;
                        }
                        
                        const tagged = tagger.tag(buffer, metadata);
                        writeFileSync(outputPath, tagged);
                        console.log(`✓ Tagged: ${track.name}\n`);
                        
                        resolve(outputPath);
                    } catch (error) {
                        reject(new Error(`Tagging failed: ${error.message}`));
                    }
                });
                
                file.on("error", reject);
                stream.on("error", reject);
                
            } catch (error) {
                reject(error);
            }
        });
    }

    async downloadAlbum(urlOrId, outputDir = null, useAppleMusic = null) {
        if (outputDir === null) outputDir = config.download.outputDir;
        if (useAppleMusic === null) useAppleMusic = config.appleMusic.enabled;

        const album = await this.getAlbum(urlOrId);
        
        let albumPath = outputDir;
        
        if (config.download.createArtistFolder) {
            albumPath = join(albumPath, Utils.sanitizeFilename(album.artists[0].name));
        }
        
        if (config.download.createAlbumTypeFolder) {
            albumPath = join(albumPath, Utils.sanitizeFilename(album.type));
        }
        
        const albumDirName = Utils.sanitizeFilename(
            Utils.formatFilename(config.download.albumTemplate, {
                albumArtist: album.artists[0].name,
                album: album.name,
                year: album.date?.split('-')[0]
            })
        );
        
        const albumDir = join(albumPath, albumDirName);
        
        if (!existsSync(albumDir)) {
            mkdirSync(albumDir, { recursive: true });
        }
        
        console.log(`\n📀 Downloading Album: ${album.name} by ${album.artists.map(a => a.name).join(', ')}`);
        console.log(`   Tracks: ${album.tracks.length}\n`);
        
        const results = [];
        
        for (const track of album.tracks) {
            const filename = Utils.sanitizeFilename(
                Utils.formatFilename(config.download.trackFilenameInAlbum, {
                    trackNumber: track.number,
                    title: track.name,
                    artist: album.artists[0].name
                })
            ) + '.m4a';
            const filepath = join(albumDir, filename);
            
            try {
                const fullTrack = await this.getMetadataTrack(track.id);
                await this.downloadTrackToFile(fullTrack, filepath, useAppleMusic);
                results.push({ success: true, track: track.name, path: filepath });
            } catch (error) {
                console.error(`✗ Failed: ${track.name} - ${error.message}\n`);
                results.push({ success: false, track: track.name, error: error.message });
            }
        }
        
        const successful = results.filter(r => r.success).length;
        console.log(`\n✓ Album download complete: ${successful}/${album.tracks.length} tracks successful`);
        
        return { album, results, outputDir: albumDir };
    }

    async downloadPlaylist(urlOrId, outputDir = null, useAppleMusic = null) {
        if (outputDir === null) outputDir = config.download.outputDir;
        if (useAppleMusic === null) useAppleMusic = config.appleMusic.enabled;

        const playlist = await this.getPlaylist(urlOrId);
        
        const playlistDirName = Utils.sanitizeFilename(
            Utils.formatFilename(config.download.playlistTemplate, {
                playlistName: playlist.name,
                owner: playlist.owner
            })
        );
        
        const playlistDir = join(outputDir, playlistDirName);
        
        if (!existsSync(playlistDir)) {
            mkdirSync(playlistDir, { recursive: true });
        }
        
        console.log(`\n📝 Downloading Playlist: ${playlist.name}`);
        console.log(`   Owner: ${playlist.owner}`);
        console.log(`   Tracks: ${playlist.tracks.length}\n`);
        
        const results = [];
        
        for (let i = 0; i < playlist.tracks.length; i++) {
            const track = playlist.tracks[i];
            const filename = Utils.sanitizeFilename(
                Utils.formatFilename(config.download.trackFilenameInPlaylist, {
                    index: i + 1,
                    artist: track.artists[0].name,
                    title: track.name
                })
            ) + '.m4a';
            const filepath = join(playlistDir, filename);
            
            try {
                await this.downloadTrackToFile(track, filepath, useAppleMusic);
                results.push({ success: true, track: track.name, path: filepath });
            } catch (error) {
                console.error(`✗ Failed: ${track.name} - ${error.message}\n`);
                results.push({ success: false, track: track.name, error: error.message });
            }
        }
        
        const successful = results.filter(r => r.success).length;
        console.log(`\n✓ Playlist download complete: ${successful}/${playlist.tracks.length} tracks successful`);
        
        return { playlist, results, outputDir: playlistDir };
    }
}

export class M4ATagger {
  tag(m4aBuffer, metadata) {
    const boxes = this.parseTopLevelBoxes(m4aBuffer);
    
    let ftyp = null;
    let moov = null;
    const otherBoxes = [];
    
    for (const box of boxes) {
      if (box.type === "ftyp") {
        ftyp = box.data;
      } else if (box.type === "moov") {
        moov = box.data;
      } else {
        otherBoxes.push(box.data);
      }
    }

    if (!ftyp || !moov) {
      throw new Error("Invalid M4A: missing ftyp or moov");
    }

    const newMoov = this.addMetadataToMoov(moov, metadata);

    const sizeDiff = newMoov.length - moov.length;
    if (sizeDiff !== 0) {
      this.adjustChunkOffsets(newMoov, sizeDiff);
    }

    return Buffer.concat([ftyp, newMoov, ...otherBoxes]);
  }

  addMetadataToMoov(moov, metadata) {
    const children = this.parseChildBoxes(moov, 8);
    const newChildren = [];
    let hasUdta = false;

    for (const child of children) {
      if (child.type === "udta") {
        hasUdta = true;
        newChildren.push(this.updateUdta(child.data, metadata));
      } else {
        newChildren.push(child.data);
      }
    }

    if (!hasUdta) {
      newChildren.push(this.createUdta(metadata));
    }

    return this.buildBox("moov", Buffer.concat(newChildren));
  }

  updateUdta(udta, metadata) {
    const children = this.parseChildBoxes(udta, 8);
    const newChildren = [];
    let hasMeta = false;

    for (const child of children) {
      if (child.type === "meta") {
        hasMeta = true;
        newChildren.push(this.updateMeta(child.data, metadata));
      } else {
        newChildren.push(child.data);
      }
    }

    if (!hasMeta) {
      newChildren.push(this.createMeta(metadata));
    }

    return this.buildBox("udta", Buffer.concat(newChildren));
  }

  createUdta(metadata) {
    return this.buildBox("udta", this.createMeta(metadata));
  }

  updateMeta(meta, metadata) {
    const versionFlags = meta.subarray(8, 12);
    const children = this.parseChildBoxes(meta, 12);
    const newChildren = [];
    let hasIlst = false;

    for (const child of children) {
      if (child.type === "ilst") {
        hasIlst = true;
        newChildren.push(this.updateIlst(child.data, metadata));
      } else {
        newChildren.push(child.data);
      }
    }

    if (!hasIlst) {
      newChildren.push(this.createIlst(metadata));
    }

    const payload = Buffer.concat([versionFlags, ...newChildren]);
    return this.buildBox("meta", payload);
  }

  createMeta(metadata) {
    const versionFlags = Buffer.alloc(4, 0);
    const hdlr = this.createHdlr();
    const ilst = this.createIlst(metadata);
    
    return this.buildBox("meta", Buffer.concat([versionFlags, hdlr, ilst]));
  }

  createHdlr() {
    const payload = Buffer.alloc(25);
    payload.writeUInt32BE(0, 0);
    payload.writeUInt32BE(0, 4);
    payload.write("mdir", 8, "ascii");
    payload.write("appl", 12, "ascii");

    return this.buildBox("hdlr", payload);
  }

  updateIlst(ilst, metadata) {
    return this.createIlst(metadata);
  }

  createIlst(metadata) {
    const items = [];

    if (metadata.title) items.push(this.createTextTag("©nam", metadata.title));
    if (metadata.artist) items.push(this.createTextTag("©ART", metadata.artist));
    if (metadata.album) items.push(this.createTextTag("©alb", metadata.album));
    if (metadata.albumArtist) items.push(this.createTextTag("aART", metadata.albumArtist));
    if (metadata.composer) items.push(this.createTextTag("©wrt", metadata.composer));
    if (metadata.year) items.push(this.createTextTag("©day", metadata.year));
    if (metadata.genre) items.push(this.createTextTag("©gen", metadata.genre));
    if (metadata.comment) items.push(this.createTextTag("©cmt", metadata.comment));
    if (metadata.lyrics) items.push(this.createTextTag("©lyr", metadata.lyrics));
    if (metadata.copyright) items.push(this.createTextTag("cprt", metadata.copyright));
    if (metadata.encoder) items.push(this.createTextTag("©too", metadata.encoder));
    if (metadata.isrc) items.push(this.createIsrcTag(metadata.isrc));

    if (metadata.track !== undefined) {
      items.push(this.createTrackDiscTag("trkn", metadata.track, metadata.trackTotal || 0));
    }

    if (metadata.disc !== undefined) {
      items.push(this.createTrackDiscTag("disk", metadata.disc, metadata.discTotal || 0));
    }

    if (metadata.bpm !== undefined) {
      items.push(this.createUint16Tag("tmpo", metadata.bpm));
    }

    if (metadata.compilation !== undefined) {
      items.push(this.createUint8Tag("cpil", metadata.compilation ? 1 : 0));
    }

    if (metadata.cover) {
      items.push(this.createCoverTag(metadata.cover));
    }

    return this.buildBox("ilst", Buffer.concat(items));
  }

  createTextTag(name, value) {
    const textData = Buffer.from(value, "utf-8");
    
    const dataPayload = Buffer.alloc(8 + textData.length);
    dataPayload.writeUInt32BE(0x00000001, 0);
    dataPayload.writeUInt32BE(0, 4);
    textData.copy(dataPayload, 8);
    
    const dataBox = this.buildBox("data", dataPayload);
    
    return this.buildBox(name, dataBox);
  }

  createTrackDiscTag(name, num, total) {
    const dataPayload = Buffer.alloc(16);
    dataPayload.writeUInt32BE(0x00000000, 0);
    dataPayload.writeUInt32BE(0, 4);
    dataPayload.writeUInt16BE(0, 8);
    dataPayload.writeUInt16BE(num, 10);
    dataPayload.writeUInt16BE(total, 12);
    dataPayload.writeUInt16BE(0, 14);
    
    const dataBox = this.buildBox("data", dataPayload);
    
    return this.buildBox(name, dataBox);
  }

  createUint16Tag(name, value) {
    const dataPayload = Buffer.alloc(10);
    dataPayload.writeUInt32BE(0x00000015, 0);
    dataPayload.writeUInt32BE(0, 4);
    dataPayload.writeUInt16BE(value, 8);
    
    const dataBox = this.buildBox("data", dataPayload);
    
    return this.buildBox(name, dataBox);
  }

  createUint8Tag(name, value) {
    const dataPayload = Buffer.alloc(9);
    dataPayload.writeUInt32BE(0x00000015, 0);
    dataPayload.writeUInt32BE(0, 4);
    dataPayload.writeUInt8(value, 8);
    
    const dataBox = this.buildBox("data", dataPayload);
    
    return this.buildBox(name, dataBox);
  }

  createIsrcTag(isrc) {
    return this.createCustomTag("com.apple.iTunes", "ISRC", isrc);
  }

  createCustomTag(mean, name, value) {
    const meanPayload = Buffer.alloc(4 + mean.length);
    meanPayload.writeUInt32BE(0, 0);
    Buffer.from(mean, "utf-8").copy(meanPayload, 4);
    const meanBox = this.buildBox("mean", meanPayload);

    const namePayload = Buffer.alloc(4 + name.length);
    namePayload.writeUInt32BE(0, 0);
    Buffer.from(name, "utf-8").copy(namePayload, 4);
    const nameBox = this.buildBox("name", namePayload);

    const valueData = Buffer.from(value, "utf-8");
    const dataPayload = Buffer.alloc(8 + valueData.length);
    dataPayload.writeUInt32BE(0x00000001, 0);
    dataPayload.writeUInt32BE(0, 4);
    valueData.copy(dataPayload, 8);
    const dataBox = this.buildBox("data", dataPayload);

    return this.buildBox("----", Buffer.concat([meanBox, nameBox, dataBox]));
  }

  createCoverTag(coverBuffer) {
    let imageType = 0x0D;
    
    if (coverBuffer[0] === 0x89 && coverBuffer[1] === 0x50) {
      imageType = 0x0E;
    }

    const dataPayload = Buffer.alloc(8 + coverBuffer.length);
    dataPayload.writeUInt32BE(imageType, 0);
    dataPayload.writeUInt32BE(0, 4);
    coverBuffer.copy(dataPayload, 8);
    
    const dataBox = this.buildBox("data", dataPayload);
    
    return this.buildBox("covr", dataBox);
  }

  adjustChunkOffsets(moov, sizeDiff) {
    const stco = this.findBoxDeep(moov, "stco");
    if (stco) {
      const entryCount = moov.readUInt32BE(stco.offset + 12);
      let offset = stco.offset + 16;
      
      for (let i = 0; i < entryCount; i++) {
        const currentOffset = moov.readUInt32BE(offset);
        moov.writeUInt32BE(currentOffset + sizeDiff, offset);
        offset += 4;
      }
    }

    const co64 = this.findBoxDeep(moov, "co64");
    if (co64) {
      const entryCount = moov.readUInt32BE(co64.offset + 12);
      let offset = co64.offset + 16;
      
      for (let i = 0; i < entryCount; i++) {
        const currentOffset = moov.readBigUInt64BE(offset);
        moov.writeBigUInt64BE(currentOffset + BigInt(sizeDiff), offset);
        offset += 8;
      }
    }
  }

  parseTopLevelBoxes(data) {
    const boxes = [];
    let offset = 0;

    while (offset < data.length - 8) {
      let size = data.readUInt32BE(offset);
      const type = data.subarray(offset + 4, offset + 8).toString("ascii");

      if (size === 1 && offset + 16 <= data.length) {
        size = Number(data.readBigUInt64BE(offset + 8));
      } else if (size === 0) {
        size = data.length - offset;
      }

      if (size < 8 || offset + size > data.length) break;

      boxes.push({
        type,
        offset,
        data: data.subarray(offset, offset + size)
      });

      offset += size;
    }

    return boxes;
  }

  parseChildBoxes(parent, headerSize) {
    const boxes = [];
    let offset = headerSize;
    const end = parent.length;

    while (offset < end - 8) {
      const size = parent.readUInt32BE(offset);
      const type = parent.subarray(offset + 4, offset + 8).toString("ascii");

      if (size < 8 || offset + size > end) break;

      boxes.push({
        type,
        data: parent.subarray(offset, offset + size)
      });

      offset += size;
    }

    return boxes;
  }

  findBoxDeep(data, targetType) {
    const search = (start, end) => {
      let offset = start;
      while (offset < end - 8) {
        const size = data.readUInt32BE(offset);
        const type = data.subarray(offset + 4, offset + 8).toString("ascii");
        
        if (size < 8 || offset + size > end) break;
        
        if (type === targetType) {
          return { offset, size };
        }
        
        const containers = ["moov", "trak", "mdia", "minf", "stbl", "udta", "meta", "ilst"];
        if (containers.includes(type)) {
          const headerSize = type === "meta" ? 12 : 8;
          const found = search(offset + headerSize, offset + size);
          if (found) return found;
        }
        
        offset += size;
      }
      return null;
    };
    
    return search(8, data.length);
  }

  buildBox(type, payload) {
    const size = 8 + payload.length;
    const box = Buffer.alloc(size);
    box.writeUInt32BE(size, 0);
    
    if (type.length === 4) {
      box.write(type, 4, "latin1");
    } else {
      box.write(type, 4, "ascii");
    }
    
    payload.copy(box, 8);
    return box;
  }
}

async function main() {
    const args = process.argv.slice(2);
    
    if (args.length < 1 || args.includes('--help')) {
        console.log(`
Spotify Downloader with small customization.

Usage:
  greenloader <spotify-url> [options]

Options:
  --no-apple     Disable adding Apple Music metadata
  --output DIR   Output directory (default: ./downloads)

Examples:
  - Generate config file
  greenloader --init
  
  - Download a single track
  greenloader https://open.spotify.com/track/xxxxx

  - Download an album
  greenloader https://open.spotify.com/album/xxxxx

  - Download a playlist
  greenloader https://open.spotify.com/playlist/xxxxx

  - Disable Apple Music metadata
  greenloader <url> --no-apple
  
  - Resume Interrupted Download
  greenloader <url> --skip-existing

Features:
  - Track, Album, and Playlist downloads
  - Apple Music metadata (composer, genre, etc.)
  - High-quality artwork (3000x3000 from Apple Music)
  - Synced lyrics support
  - Proper ID3 tagging with ISRC
  - Premium quality (256kbps AAC) when available
        `);
        process.exit(1);
    }

    const url = args[0];
    const useAppleMusic = config.appleMusic.enabled && !args.includes('--no-apple');
    const outputIndex = args.indexOf('--output');
    const outputDir = outputIndex !== -1 ? args[outputIndex + 1] : config.download.outputDir;
    const skipExisting = args.includes('--skip-existing');
    if (skipExisting) config.advanced.skipExisting = true;

    const cookie = config.spotify.cookie;

    try {
        const session = new GreenSession({ cookie });
        const me = await session.getMe();
        const plans = await session.getPlans();
        
        console.log(`\n👤 Logged in as: ${me.name}`);
        console.log(`📊 Account type: ${plans.product}`);
        console.log(`🍎 Apple Music metadata: ${useAppleMusic ? 'Enabled' : 'Disabled'}\n`);

        const type = Utils.parseType(url);

        switch (type) {
            case 'track':
                const track = await session.getMetadataTrack(url);
                const trackFilename = `${Utils.sanitizeFilename(track.artists[0].name)} - ${Utils.sanitizeFilename(track.name)}.m4a`;
                const trackPath = join(outputDir, trackFilename);
                
                if (!existsSync(outputDir)) {
                    mkdirSync(outputDir, { recursive: true });
                }
                
                await session.downloadTrackToFile(track, trackPath, useAppleMusic);
                console.log(`\n✓ Track saved to: ${trackPath}`);
                break;

            case 'album':
                const albumResult = await session.downloadAlbum(url, outputDir, useAppleMusic);
                console.log(`\n✓ Album saved to: ${albumResult.outputDir}`);
                break;

            case 'playlist':
                const playlistResult = await session.downloadPlaylist(url, outputDir, useAppleMusic);
                console.log(`\n✓ Playlist saved to: ${playlistResult.outputDir}`);
                break;

            default:
                console.error('❌ Unsupported URL type. Please provide a track, album, or playlist URL.');
                process.exit(1);
        }

        console.log('\n✅ All done!\n');
    } catch (error) {
        console.error(error);
        console.error(`\n❌ Error: ${error.message}\n`);
        process.exit(1);
    }
}

main();