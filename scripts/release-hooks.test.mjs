/** @file Verify phone, Wear and iOS delivery decisions, version stamping, native compatibility, destinations and toolkit pins. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { stamp } from './release-hooks.mjs';
import { applicationIdentity } from './release-inputs.mjs';
import { checkRepository, validateManifest, validateClientDiagnosticVersionContract } from './release-metadata.mjs';
import { sourceEnvironment } from '@darkmachines-net/expo-release';
import { selectRelease } from '@darkmachines-net/expo-release/engine';
import { parse as parseYaml } from 'yaml';
const root=fileURLToPath(new URL('../',import.meta.url));
const config=JSON.parse(fs.readFileSync(path.join(root,'release.config.json')));
const allocation={server:true,native:true,bump:'major',versions:{server:'0.99.0',mobile:'1.0.0'},pair:[101,102]};

test('version stamping keeps every current mirror and diagnostic platform consistent', async t => {
  const copy=fs.mkdtempSync(path.join(os.tmpdir(),'release-metadata-'));
  t.after(()=>fs.rmSync(copy,{recursive:true,force:true}));
  for(const file of [...config.metadataFiles,'mobile/eas.json']){const destination=path.join(copy,file);fs.mkdirSync(path.dirname(destination),{recursive:true});fs.copyFileSync(path.join(root,file),destination);}
  stamp(copy,allocation);
  const app=JSON.parse(fs.readFileSync(path.join(copy,'mobile/app.json')));
  assert.equal(app.expo.version,'1.0.0');
  assert.equal(app.expo.ios.buildNumber,'101');
  const release=JSON.parse(fs.readFileSync(path.join(copy,'shared/release.json')));
  assert.equal(release.server.version,'0.99.0');assert.equal(release.android.mobile.version_code,101);assert.equal(release.android.wear.version_code,102);
  const diagnostics=JSON.parse(fs.readFileSync(path.join(copy,'shared/client-diagnostic-versions.json')));
  for(const platform of ['android_phone','ios','wear_os']) {
    assert.equal(diagnostics.supported_versions[platform][0],'1.0.0');
    assert.equal(new Set(diagnostics.supported_versions[platform]).size,diagnostics.supported_versions[platform].length);
  }
  assert.deepEqual((await checkRepository(copy)).errors,[]);
  delete app.expo.ios;
  fs.writeFileSync(path.join(copy,'mobile/app.json'),JSON.stringify(app));
  assert.ok((await checkRepository(copy)).errors.some(error=>error.includes('expo.ios.buildNumber')));
});

test('legacy duplicate codes, release tags and missing iOS diagnostics are rejected', () => {
  const manifest=JSON.parse(fs.readFileSync(path.join(root,'shared/release.json')));
  manifest.android.mobile.version_code=manifest.android.wear.version_code=8;
  manifest.android.mobile.native_release_tag='v0.13.2';
  const errors=validateManifest(manifest);
  for(const message of ['must be odd','globally unique','native-vMAJOR.MINOR.PATCH'])assert.ok(errors.some(error=>error.includes(message)));
  const diagnostics=JSON.parse(fs.readFileSync(path.join(root,'shared/client-diagnostic-versions.json')));
  delete diagnostics.supported_versions.ios;
  const invalid=validateClientDiagnosticVersionContract(manifest,diagnostics,fs.readFileSync(path.join(root,'backend/openapi/v1.yaml'),'utf8'));
  assert.ok(invalid.some(error=>error.includes('must define exactly')));
});

test('OTA patch stamps the bundle version without manufacturing a new binary build number', t => {
  const copy=fs.mkdtempSync(path.join(os.tmpdir(),'release-ota-metadata-'));
  t.after(()=>fs.rmSync(copy,{recursive:true,force:true}));
  for(const file of config.metadataFiles){const destination=path.join(copy,file);fs.mkdirSync(path.dirname(destination),{recursive:true});fs.copyFileSync(path.join(root,file),destination);}
  stamp(copy,{...allocation,server:false,native:false,bump:'patch',versions:{mobile:'1.1.2'}});
  assert.equal(JSON.parse(fs.readFileSync(path.join(copy,'mobile/release-version.json'))).version,'1.1.2');
  assert.deepEqual(fs.readFileSync(path.join(copy,'shared/release.json')),fs.readFileSync(path.join(root,'shared/release.json')));
});

test('the real Expo SDK ignores stamped versions but retains native compatibility', {timeout:180000}, () => {
  const app=path.join(root,'mobile'),require=createRequire(path.join(app,'package.json'));
  const sdk=require.resolve('@expo/fingerprint');
  const platforms=['android','ios'];
  const env=sourceEnvironment(JSON.parse(fs.readFileSync(path.join(root,'mobile/eas.json'))).build.production.env);
  const fingerprint=platform=>JSON.parse(execFileSync(process.execPath,['-e',
    'require(process.argv[1]).createFingerprintAsync(process.cwd(),{platforms:[process.argv[2]],silent:true}).then(x=>console.log(JSON.stringify(x)))',sdk,platform],
    {cwd:app,env:{...env,EAS_BUILD_PLATFORM:platform},encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024}));
  const before=Object.fromEntries(platforms.map(p=>[p,fingerprint(p)]));
  // SDK 58 normalizes React Native autolinking into named module arrays.
  for (const [platform, value] of Object.entries(before)) {
    const expo = JSON.parse(value.sources.find(source => source.id === 'expoAutolinkingConfig:' + platform)?.contents ?? '{}');
    const native = JSON.parse(value.sources.find(source => source.id === 'rncoreAutolinkingConfig:' + platform)?.contents ?? '[]');
    for (const name of platform === 'android' ? ['expo-updates', '@calibrate/wear-pairing'] : ['expo-updates']) {
      assert.ok(expo.modules?.some(module => module.packageName === name), name + ' must contribute to native compatibility');
    }
    if (platform === 'android') assert.ok(native.some(module => module.name === 'react-native-health-connect' && module.platforms?.android),
      'Health Connect Android discovery must contribute to native compatibility');
  }
  const originals=new Map(config.metadataFiles.map(file=>[file,fs.readFileSync(path.join(root,file))]));
  try {
    stamp(root,allocation);
    for(const platform of platforms){const after=fingerprint(platform);assert.equal(after.hash,before[platform].hash);
      assert.ok(after.sources.some(source=>source.id=== 'expoAutolinkingConfig:'+platform || source.reasons.some(reason=>reason.includes('Autolinking'))));}
  } finally {for(const [file,bytes] of originals)fs.writeFileSync(path.join(root,file),bytes);}
});

test('configured identity, approval environments and destinations remain explicit', () => {
  assert.equal(config.schemaVersion,3);
  assert.deepEqual(config.server.deployment, { provider: 'gcp', project: 'calibrate-health', region: 'us-central1',
    api: 'calibrate-api', migrationJob: 'calibrate-migrate', hostingSite: 'calibrate-health',
    registry: 'us-central1-docker.pkg.dev/calibrate-health/application/server', origin: 'https://calibratehealth.app', readinessPath: '/api/v1/readyz' });
  assert.ok(config.profiles.production.approvalEnvironment);assert.equal(config.deployEnvironment,'gcp-production');
  const eas=JSON.parse(fs.readFileSync(path.join(root,'mobile/eas.json')));
  assert.equal(eas.cli.version,'25.3.0');
  assert.deepEqual(config.mobile.targets.map(t=>t.id),['phone','wear','ios']);
  assert.equal(config.mobile.targets[2].builder,'eas');
  assert.equal(config.mobile.targets[2].applicationId,'app.calibratehealth.mobile');
  assert.deepEqual(Object.keys(config.profiles),['beta','production']);
  assert.equal(config.profiles.beta.approvalEnvironment,'preview');
  for (const name of ['beta','production']) {
    const profile=config.profiles[name];
    assert.equal(eas.build[name].channel,name);
    assert.equal(profile.signingEnvironment,'native-release-signing');
    assert.equal(profile.submitEnvironment,name === 'beta' ? 'play-internal' : 'play-production');
    assert.equal(config.deployEnvironment,'gcp-production');assert.equal(profile.submit,true);
    assert.equal(eas.build[name].environment,name === 'beta' ? 'preview' : 'production');
    assert.equal(eas.build[name].distribution,'store');assert.equal(eas.build[name].autoIncrement,false);
    assert.equal(eas.build[name].env.EXPO_PUBLIC_CALIBRATE_SERVER_URL,'https://calibratehealth.app');
    assert.equal(eas.submit[profile.submitProfiles.ios].ios.ascAppId,'6826924944');
    for (const target of ['phone','wear']) {
      const submit=eas.submit[profile.submitProfiles[target]].android;
      const track=name === 'beta' ? 'internal' : 'production';
      assert.equal(submit.track,target === 'wear' ? 'wear:'+track : track);
      assert.equal(submit.releaseStatus,name === 'beta' ? 'completed' : 'draft');
    }
  }
  assert.equal(eas.build.development.developmentClient,true);
  assert.equal(eas.build.development.channel,undefined);
  assert.equal(config.server.metadataOnNative,true);
});

test('both GCP profiles require the same locked infrastructure and a separate apply approval', () => {
  const terraform = { directory: 'deploy/gcp', version: '1.13.5',
    planEnvironment: 'gcp-production-plan', applyEnvironment: 'gcp-production-apply' };
  for (const profile of Object.values(config.profiles)) {
    assert.deepEqual(config.terraform, terraform);
    for (const environment of [profile.approvalEnvironment, config.deployEnvironment,
      profile.signingEnvironment, profile.submitEnvironment, terraform.planEnvironment,
      config.development.approvalEnvironment]) {
      assert.notEqual(terraform.applyEnvironment, environment);
    }
  }
  assert.ok(fs.existsSync(path.join(root, terraform.directory, '.terraform.lock.hcl')));
  const backend = fs.readFileSync(path.join(root, terraform.directory, 'versions.tf'), 'utf8');
  assert.match(backend, /backend "gcs"\s*\{\s*bucket = "calibrate-health-tfstate-234661857427"\s*prefix = "application"\s*\}/);
  const workflow = parseYaml(fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8'));
  assert.equal(workflow.permissions['id-token'], 'write');
});

/** Model a delivered native release with separate phone and Wear receipts for the shared Android runtime. */
function submittedRelease(profile) {
  const value = { ...config, mobile: { ...config.mobile, platforms: ['android', 'ios'] } };
  const fingerprints = { android: 'android-native', ios: 'ios-native' };
  const observation = { family: 'native-family', server: 'server-source', js: { android: 'android-js', ios: 'ios-js' },
    fingerprints: { beta: fingerprints, production: fingerprints } };
  const versions = { mobile: '6.0.0', server: config.server.versionFloor };
  const history = { mobile: { version: versions.mobile, family: observation.family, pairCodeFloor: 32 },
    server: { version: versions.server }, baselines: {} };
  history.baselines[`${profile}/deploy/server`] = { input: observation.server };
  for (const { id, platform } of config.mobile.targets) {
    const binary = { run: '123', build: 'a'.repeat(40), runtime: '6', fingerprint: fingerprints[platform] };
    history.baselines[`${profile}/build/${id}`] = binary;
    history.baselines[`${profile}/submit/${id}`] = { ...binary };
    history.baselines[`${profile}/js/${platform}`] = { input: observation.js[platform] };
  }
  return { value, observation, versions, history };
}

test('each unsubmitted target requires a fresh code pair and server diagnostics even with unchanged inputs', () => {
  for (const profile of Object.keys(config.profiles)) {
    for (const { id } of config.mobile.targets) {
      const { value, observation, history } = submittedRelease(profile);
      delete history.baselines[`${profile}/submit/${id}`];
      const plan = selectRelease(value, profile, observation, history);
      assert.equal(plan.native, true, `Missing ${profile} submission for ${id}`);
      assert.equal(plan.server, true);
      assert.equal(plan.versions.mobile, '6.1.0');
      assert.equal(plan.runtime, '6');
      assert.deepEqual(plan.pair, [33, 34]);
      assert.deepEqual(plan.ota, ['android', 'ios']);
      for (const target of config.mobile.targets) {
        assert.ok(plan.operations.includes(`${profile}/build/${target.id}`));
        assert.ok(plan.operations.includes(`${profile}/submit/${target.id}`));
      }
    }
  }
});

test('infrastructure-only releases check drift without bumping versions or deploying unchanged apps', () => {
  for (const profile of Object.keys(config.profiles)) {
    const { value, observation, versions, history } = submittedRelease(profile);
    for (const state of ['pending', 'failure', 'success']) {
      history.baselines[`${profile}/apply/terraform`] = { state };
      const plan = selectRelease(value, profile, observation, history);
      assert.equal(plan.terraform, true);
      assert.equal(plan.noop, false);
      assert.equal(plan.server, false);
      assert.equal(plan.native, false);
      assert.equal(plan.pair, null);
      assert.deepEqual(plan.ota, []);
      assert.deepEqual(plan.versions, versions);
      assert.deepEqual(plan.operations, [`${profile}/apply/terraform`]);
    }
    const serverChange = selectRelease(value, profile, { ...observation, server: 'changed-server' }, history);
    assert.equal(serverChange.server, true);
    assert.equal(serverChange.terraform, true);
    assert.deepEqual(serverChange.operations, [`${profile}/apply/terraform`, `${profile}/publish/server`, `${profile}/deploy/server`]);
  }
});

test('platform-specific bundle edits select only their platform while shared edits select both', t => {
  const copy=fs.mkdtempSync(path.join(os.tmpdir(),'release-inputs-'));
  t.after(()=>fs.rmSync(copy,{recursive:true,force:true}));
  /** Run Git only in this disposable source-identity fixture. */
  const git=args=>execFileSync('git',args,{cwd:copy,encoding:'utf8',windowsHide:true}).trim();
  git(['init','-q']);git(['config','user.name','Test']);git(['config','user.email','test@example.invalid']);
  fs.mkdirSync(path.join(copy,'mobile/src'),{recursive:true});
  /** Commit a changed module and return both platform bundle identities. */
  const change=file=>{
    fs.writeFileSync(path.join(copy,'mobile/src',file),'export const changed=true;');
    git(['add','mobile']);git(['commit','-qm','fixture']);
    const sha=git(['rev-parse','HEAD']);
    return ['ota','ios'].map(component=>applicationIdentity(copy,sha,component));
  };
  const initial=change('shared.ts'),ios=change('feature.ios.ts'),android=change('feature.android.ts'),shared=change('other.ts');
  assert.equal(ios[0],initial[0]);assert.notEqual(ios[1],initial[1]);
  assert.notEqual(android[0],ios[0]);assert.equal(android[1],ios[1]);
  assert.notEqual(shared[0],android[0]);assert.notEqual(shared[1],android[1]);
});

test('beta promotion and public-store delivery preserve paired reservations and separate submission tracks', () => {
  const eas = JSON.parse(fs.readFileSync(path.join(root, 'mobile/eas.json')));
  assert.deepEqual(Object.keys(config.profiles), ['beta', 'production']);
  assert.deepEqual(config.mobile.targets.map(target => target.platform), ['android', 'android', 'ios']);
  assert.equal(config.mobile.builder, 'command');
  assert.equal(eas.cli.appVersionSource, 'local');
  for (const profile of ['beta', 'production']) {
    const destination = config.profiles[profile];
    const build = eas.build[profile];
    assert.equal(build.channel, profile);
    assert.equal(build.autoIncrement, false);
    assert.equal(build.env.EXPO_UPDATES_CHANNEL, profile);
    for (const target of config.mobile.targets.filter(target => target.platform === 'android')) {
      const submission = eas.submit[destination.submitProfiles[target.id]].android;
      const track = profile === 'beta' ? 'internal' : 'production';
      assert.equal(submission.track, target.id === 'wear' ? `wear:${track}` : track);
      assert.equal(submission.releaseStatus, profile === 'beta' ? 'completed' : 'draft');
    }
  }
  assert.equal(config.development.channel, 'development');
  assert.equal(config.development.promotionEnvironment, undefined);
  assert.equal(config.development.approvalEnvironment, 'preview');
  assert.equal(config.profiles.production.submitEnvironment, 'play-production');
  assert.deepEqual(config.development.platforms, ['android', 'ios']);
  const development = eas.build.development;
  assert.equal(development.developmentClient, true);
  assert.equal(development.distribution, 'internal');
  assert.equal(development.autoIncrement, false);
  assert.equal(development.channel, undefined);
  assert.equal(development.extends, undefined);
  assert.equal(development.env.EXPO_RELEASE_VARIANT, 'development');
});

test('both workflow callers and the installed package remain pinned to one immutable toolkit commit', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json')));
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json')));
  const pin = pkg.devDependencies['@darkmachines-net/expo-release'].split('#')[1];
  assert.match(pin, /^[a-f0-9]{40}$/);
  assert.ok(lock.packages['node_modules/@darkmachines-net/expo-release'].resolved.endsWith(`#${pin}`));
  for (const name of ['release', 'development']) {
    const workflow = fs.readFileSync(path.join(root, `.github/workflows/${name}.yml`), 'utf8');
    assert.ok(workflow.includes(`darkmachines-net/expo-release-template/.github/workflows/${name}.yml@${pin}`));
    const parsed = parseYaml(workflow);
    const inputs = parsed.on.workflow_dispatch.inputs;
    for (const input of Object.values(inputs)) {
      assert.ok(Object.keys(input).every(key => ['description', 'type', 'options', 'default', 'required'].includes(key)));
    }
    if (name === 'release') {
      assert.deepEqual(Object.keys(parsed.on), ['workflow_dispatch']);
      assert.deepEqual(Object.keys(inputs), ['profile', 'beta_run_id', 'override_reason', 'rebuild']);
      assert.equal(inputs.profile.default, 'beta');
      assert.deepEqual(inputs.profile.options, ['beta', 'production']);
      assert.equal(parsed.jobs.release.with.profile, "${{ inputs.profile }}");
    } else {
      assert.deepEqual(parsed.on.push.branches, [config.defaultBranch]);
      assert.deepEqual(inputs.platform.options, config.development.platforms);
      assert.equal(parsed.jobs.development.with.source, '${{ inputs.source }}');
    }
  }
});

for (const native of [true, false]) test('confirmed 3.0.0 survives the next ' + (native ? 'native' : 'server-only') + ' release', async t => {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'release-diagnostics-'));
  t.after(() => fs.rmSync(copy, { recursive: true, force: true }));
  for (const file of [...config.metadataFiles, 'mobile/eas.json']) {
    const destination = path.join(copy, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(root, file), destination);
  }
  const versions = { server: ['0.98.0'], phone: ['3.0.0'], wear: ['3.0.0'], ios: ['3.0.0'] };
  stamp(copy, { ...allocation, native, bump: native ? 'minor' : null, versions: { server: '0.99.0', mobile: '3.1.0' } }, versions);
  const lists = JSON.parse(fs.readFileSync(path.join(copy, 'shared/client-diagnostic-versions.json'))).supported_versions;
  assert.deepEqual(lists.web, ['0.99.0', '0.98.0']);
  for (const key of ['android_phone', 'wear_os', 'ios']) {
    assert.equal(lists[key][native ? 1 : 0], '3.0.0');
    assert.ok(lists[key].length <= 16);
  }
  assert.deepEqual((await checkRepository(copy, native ? {} : versions)).errors, []);
});
