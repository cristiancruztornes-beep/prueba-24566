import {useState} from 'react';
import {AndroidConfig} from '../../types/android';
import {
  generateAndroidGitCommands,
  generateAndroidGitignore,
  generateAndroidReadme,
  generateAppBuildGradle,
  generateGithubWorkflowYml,
  generateGradleProperties,
  generateProguardRules,
  generateRootBuildGradle,
  generateSettingsGradle,
} from '../../utils/androidProjectGenerators';
import {CodeViewer} from '../CodeViewer';

interface GithubActionsViewProps {
  config: AndroidConfig;
  onChange: <K extends keyof AndroidConfig>(key: K, value: AndroidConfig[K]) => void;
}

export function GithubActionsView({config, onChange}: GithubActionsViewProps) {
  const gitCmds = generateAndroidGitCommands(config);

  const files = [
    {
      id: 'workflow',
      label: 'build-apk.yml',
      path: '.github/workflows/build-apk.yml',
      language: 'YAML',
      description:
        'Descarga hev-socks5-tunnel.aar, compila con JDK 17 + Gradle 8.7 y publica app-debug.apk en Actions (y en Releases si subes un tag v*).',
      content: generateGithubWorkflowYml(config),
    },
    {
      id: 'app-gradle',
      label: 'app/build.gradle.kts',
      path: 'app/build.gradle.kts',
      language: 'Gradle KTS',
      description: 'Dependencias nativas: stream-webrtc-android:1.3.10 + hev-socks5-tunnel.aar.',
      content: generateAppBuildGradle(config),
    },
    {
      id: 'settings-gradle',
      label: 'settings.gradle.kts',
      path: 'settings.gradle.kts',
      language: 'Gradle KTS',
      description: 'Configuración de repositorios Google y Maven Central.',
      content: generateSettingsGradle(config),
    },
    {
      id: 'root-gradle',
      label: 'build.gradle.kts',
      path: 'build.gradle.kts',
      language: 'Gradle KTS',
      description: 'Android Gradle Plugin 8.5.2 y Kotlin 1.9.24.',
      content: generateRootBuildGradle(),
    },
    {
      id: 'gradle-props',
      label: 'gradle.properties',
      path: 'gradle.properties',
      language: 'Properties',
      description: 'Memoria JVM y soporte AndroidX.',
      content: generateGradleProperties(),
    },
    {
      id: 'proguard',
      label: 'proguard-rules.pro',
      path: 'app/proguard-rules.pro',
      language: 'Text',
      description: 'Mantiene clases JNI de WebRTC y hev-socks5-tunnel.',
      content: generateProguardRules(),
    },
    {
      id: 'gitignore',
      label: '.gitignore',
      path: '.gitignore',
      language: 'Text',
      description: 'Evita subir artefactos compilados, keystores y archivos locales.',
      content: generateAndroidGitignore(),
    },
    {
      id: 'readme',
      label: 'README.md',
      path: 'README.md',
      language: 'Markdown',
      description: 'Guía del repositorio para compilar e instalar el APK.',
      content: generateAndroidReadme(config),
    },
  ];

  const [selectedId, setSelectedId] = useState('workflow');
  const active = files.find((f) => f.id === selectedId) ?? files[0];

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 headline-balance">
          Compilar el APK en GitHub Actions
        </h1>
        <p className="text-sm sm:text-base text-slate-600 max-w-2xl">
          Sin instalar Android Studio: sube el proyecto descargado a GitHub y deja que{' '}
          <code className="font-mono text-slate-800">build-apk.yml</code> compile y publique tu{' '}
          <code className="font-mono text-slate-800">app-debug.apk</code> automáticamente.
        </p>
      </div>

      {/* GitHub repo config */}
      <div className="rounded-lg border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
        <h2 className="text-base font-semibold text-slate-900">Repositorio de compilación</h2>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700">Usuario GitHub</span>
            <input
              type="text"
              value={config.githubUser}
              onChange={(e) => onChange('githubUser', e.target.value)}
              placeholder="TU_USUARIO"
              spellCheck={false}
              className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm font-mono text-slate-900"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700">Nombre del repo</span>
            <input
              type="text"
              value={config.githubRepo}
              onChange={(e) => onChange('githubRepo', e.target.value)}
              placeholder="todus-vpn-android"
              spellCheck={false}
              className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm font-mono text-slate-900"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700">Rama</span>
            <input
              type="text"
              value={config.githubBranch}
              onChange={(e) => onChange('githubBranch', e.target.value)}
              placeholder="main"
              spellCheck={false}
              className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm font-mono text-slate-900"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700">Tag Release</span>
            <input
              type="text"
              value={config.releaseTag}
              onChange={(e) => onChange('releaseTag', e.target.value)}
              placeholder="v1.0.0"
              spellCheck={false}
              className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm font-mono text-slate-900 tabular-nums"
            />
          </label>
        </div>

        <label className="flex items-start gap-3 pt-2 border-t border-slate-100">
          <input
            type="checkbox"
            checked={config.enableReleaseSigning}
            onChange={(e) => onChange('enableReleaseSigning', e.target.checked)}
            className="mt-1 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-700"
          />
          <span className="text-sm text-slate-800">
            Incluir paso opcional de firma Release con GitHub Secrets
            <span className="block text-xs text-slate-500">
              Si configuras <code className="font-mono">KEYSTORE_BASE64</code>, <code className="font-mono">KEYSTORE_PASSWORD</code>, <code className="font-mono">KEY_ALIAS</code> y <code className="font-mono">KEY_PASSWORD</code> en Secrets, también compila APK firmado. Sin esos Secrets compila <code className="font-mono">app-debug.apk</code> sin fallar.
            </span>
          </span>
        </label>
      </div>

      {/* Git commands */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <CodeViewer
          title="1. Subir el proyecto a GitHub"
          languageLabel="bash"
          description="Ejecuta dentro de la carpeta descomprimida del .zip."
          content={gitCmds.initPush}
          showLineNumbers={false}
          compact
        />
        <CodeViewer
          title="2. Publicar APK en Releases (opcional)"
          languageLabel="bash"
          description="Al subir el tag, Actions adjunta el APK directamente en GitHub Releases."
          content={gitCmds.releaseTag}
          showLineNumbers={false}
          compact
        />
      </div>

      {/* File tabs */}
      <div className="space-y-3">
        <div className="flex flex-wrap gap-1.5 p-1 rounded-lg bg-slate-100 border border-slate-200">
          {files.map((file) => {
            const isActive = file.id === active.id;
            return (
              <button
                key={file.id}
                type="button"
                onClick={() => setSelectedId(file.id)}
                className={`px-3 py-1.5 text-xs font-mono font-medium rounded-md transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {file.label}
              </button>
            );
          })}
        </div>

        <CodeViewer
          title={active.path}
          filename={active.label.split('/').pop()}
          languageLabel={active.language}
          description={active.description}
          content={active.content}
        />
      </div>
    </div>
  );
}
