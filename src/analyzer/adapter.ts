export interface RawMethod {
  name: string;
  startLine: number;
  endLine: number;
  body: string;
}

export interface RawClass {
  name: string;
  kind: "class" | "mixin" | "enum" | "extension";
  startLine: number;
  endLine: number;
  extendsName?: string;
  implementsNames: string[];
  mixinNames: string[];
  methods: RawMethod[];
}

export interface RawImport {
  target: string;
  weight: number;
}

export interface RawFile {
  imports: RawImport[];
  classes: RawClass[];
  topLevelFunctions: RawMethod[];
}

export interface LanguageAdapter {
  lang: string;
  parseFile(source: string): RawFile;
}

/** Analiz pipeline'ına verilen dosya: Node ve tarayıcıda ortak sözleşme. */
export interface SourceFile {
  relPath: string;
  lang: string;
  readText(): Promise<string>;
}
