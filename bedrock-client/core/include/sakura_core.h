#ifndef SAKURA_CORE_H
#define SAKURA_CORE_H

/* C interface of the C++ core in core/sakura, called from the .NET app.
   Every function returns a UTF-8 JSON string. Free it with sakura_free. */

#ifdef __cplusplus
extern "C" {
#endif

#if defined(_WIN32) && defined(SAKURA_BUILD_DLL)
#define SAKURA_API __declspec(dllexport)
#else
#define SAKURA_API
#endif

/* {"packs":[{"id","name","description","resolution","category","uploader",
             "fileSize","downloads","hasJavaFile","updatedAt"}]}
   or {"problem":"..."} when the answer cannot be read. */
SAKURA_API char* sakura_parse_catalog(const char* json);

/* {"ok":true,"path":"..."} or {"ok":false,"problem":"..."}.
   The download must be a Bedrock pack with manifest.json at the top level. */
SAKURA_API char* sakura_install(const char* downloadPath, const char* folder,
                                const char* packName, const char* packId);

/* {"installs":[{"time","target","file","packName","packId","source","raw"}]} */
SAKURA_API char* sakura_history_read(const char* historyFile);

/* {"ok":true} or {"ok":false,"problem":"..."} */
SAKURA_API char* sakura_history_add(const char* historyFile, const char* when,
                                    const char* file, const char* packName,
                                    const char* packId, const char* source);

/* Drops the line equal to oldRaw and adds the new entry. */
SAKURA_API char* sakura_history_replace(const char* historyFile, const char* oldRaw,
                                        const char* when, const char* file,
                                        const char* packName, const char* packId,
                                        const char* source);

/* {"note":"Removed the old file: ..."} or {"note":""} */
SAKURA_API char* sakura_remove_old(const char* oldPath, const char* newPath);

/* 1 = newer file, 0 = current, 2 = not listed, 3 = unknown (no catalog date). */
SAKURA_API int sakura_update_state(const char* installedTime, const char* packId,
                                   const char* updatedAt, int listed);

/* {"targets":[{"key","label","version","profile","folder","exists"}]} */
SAKURA_API char* sakura_detect_targets(void);

SAKURA_API void sakura_free(char* text);

#ifdef __cplusplus
}
#endif

#endif
