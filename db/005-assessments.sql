-- Records from a curated import. Changes to local policies require a new version.
CREATE TABLE frameworks (
  id text NOT NULL, version text NOT NULL, publisher text NOT NULL, publication_month date NOT NULL,
  source_uri text NOT NULL, license_uri text NOT NULL, sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
  imported_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(id,version)
);
INSERT INTO frameworks VALUES ('nist.sp.800-218','1.1','NIST','2022-02-01',
  'https://csrc.nist.gov/files/pubs/sp/800/218/final/docs/nist.sp.800-218.ssdf-table.xlsx',
  'https://www.nist.gov/copyrights-disclaimers',
  'f5729c4c6c792cbf6cfbea74eee7cc84c579b2109006fe3cbfa8934eb460bd55');
CREATE TABLE controls (
  framework_id text NOT NULL, version text NOT NULL, original_id text NOT NULL, summary text NOT NULL,
  PRIMARY KEY(framework_id,version,original_id),
  FOREIGN KEY(framework_id,version) REFERENCES frameworks
);
INSERT INTO controls VALUES
  ('nist.sp.800-218','1.1','PW.9.2','Implement default settings and document them for administrators.'),
  ('nist.sp.800-218','1.1','PW.4.4','Check acquired components against organizational requirements throughout their lifecycle.');
CREATE TABLE profile_rules (
  profile text NOT NULL, procedure_id text NOT NULL, control_id text NOT NULL,
  weight integer NOT NULL CHECK(weight>0), mandatory boolean NOT NULL, critical boolean NOT NULL,
  requirement text NOT NULL, framework_id text NOT NULL, version text NOT NULL, original_id text NOT NULL,
  rationale text NOT NULL, limitation text NOT NULL, author text NOT NULL,
  PRIMARY KEY(profile,procedure_id), UNIQUE(profile,control_id),
  FOREIGN KEY(framework_id,version,original_id) REFERENCES controls
);
INSERT INTO profile_rules VALUES
 ('fixture@1.0.0','container-user','LOCAL-01',1,true,true,
 'Declare a numeric non-root final user in the supported container recipe.',
 'nist.sp.800-218','1.1','PW.9.2','The user declaration is one security-related default.',
 'No runtime identity or documentation verification.','UCAP interpretation'),
 ('fixture@1.0.0','lock-consistency','LOCAL-02',1,true,false,
 'Keep the supported root dependency declarations consistent with the lockfile.',
 'nist.sp.800-218','1.1','PW.4.4','Declaration agreement is one local dependency policy check.',
 'No dependency safety or lifecycle conclusion.','UCAP interpretation');
CREATE TABLE assets (
 id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES organizations, name text NOT NULL,
 fixture text NOT NULL, snapshot_digest text NOT NULL CHECK(snapshot_digest ~ '^[0-9a-f]{64}$'),
 authorized_by uuid NOT NULL, authorized_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(organization_id,id), UNIQUE(organization_id,id,snapshot_digest),
 FOREIGN KEY(organization_id,authorized_by) REFERENCES users(organization_id,id)
);
ALTER TABLE role_grants ADD FOREIGN KEY(organization_id,asset_id) REFERENCES assets(organization_id,id);
CREATE TABLE assessments (
 id uuid PRIMARY KEY, organization_id uuid NOT NULL, asset_id uuid NOT NULL,
 snapshot_digest text NOT NULL, requested_by uuid NOT NULL, requested_at timestamptz NOT NULL DEFAULT now(),
 profile text NOT NULL CHECK(profile='fixture@1.0.0'), correlation_id uuid NOT NULL,
 UNIQUE(organization_id,asset_id,id,snapshot_digest),
 FOREIGN KEY(organization_id,asset_id,snapshot_digest) REFERENCES assets(organization_id,id,snapshot_digest),
 FOREIGN KEY(organization_id,requested_by) REFERENCES users(organization_id,id)
);
ALTER TABLE assessments ADD UNIQUE(organization_id,id);
ALTER TABLE jobs ADD FOREIGN KEY(organization_id,id) REFERENCES assessments(organization_id,id);
ALTER TABLE evidence_objects ADD FOREIGN KEY(organization_id,asset_id,assessment_id,snapshot_digest)
 REFERENCES assessments(organization_id,asset_id,id,snapshot_digest);
CREATE TABLE request_keys (
 actor uuid REFERENCES users, key uuid, digest text NOT NULL, resource_id uuid NOT NULL,
 PRIMARY KEY(actor,key)
);
ALTER TABLE evidence_objects ADD UNIQUE(assessment_id,id);
CREATE TABLE reports (
 FOREIGN KEY(assessment_id,evidence_id) REFERENCES evidence_objects(assessment_id,id),
 assessment_id uuid PRIMARY KEY REFERENCES assessments,
 evidence_id uuid UNIQUE NOT NULL REFERENCES evidence_objects,
 manifest jsonb NOT NULL, outcomes jsonb NOT NULL, collected_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON frameworks,controls,profile_rules,assets,assessments,reports TO ucap_worker,ucap_api;
GRANT INSERT ON assets,assessments TO ucap_api;
GRANT INSERT, SELECT ON request_keys TO ucap_api;
GRANT INSERT ON reports TO ucap_worker;
