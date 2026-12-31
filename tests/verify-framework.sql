-- Disposable migration checks. Roll back every probe, including the synthetic version.
BEGIN;
DO $$
DECLARE
  source frameworks%ROWTYPE;
  role_name text;
  relation_name text;
BEGIN
  SELECT * INTO STRICT source FROM frameworks WHERE id='nist.sp.800-218' AND version='1.1';
  IF source.publisher <> 'NIST' OR source.publication_month <> DATE '2022-02-01'
    OR source.sha256 <> 'f5729c4c6c792cbf6cfbea74eee7cc84c579b2109006fe3cbfa8934eb460bd55'
    OR source.source_uri <> 'https://csrc.nist.gov/files/pubs/sp/800/218/final/docs/nist.sp.800-218.ssdf-table.xlsx'
    OR source.license_uri <> 'https://www.nist.gov/copyrights-disclaimers'
    THEN RAISE EXCEPTION 'Unexpected framework provenance'; END IF;
  IF (SELECT count(*) FROM profile_rules WHERE profile='fixture@1.0.0') <> 2 OR
    (SELECT count(*) FROM profile_rules WHERE profile='fixture@1.0.0'
      AND framework_id=source.id AND version=source.version AND author='UCAP interpretation'
      AND length(trim(limitation))>0 AND length(trim(rationale))>0
      AND (procedure_id,control_id,original_id,critical) IN
        (('container-user','LOCAL-01','PW.9.2',true),('lock-consistency','LOCAL-02','PW.4.4',false))
      AND mandatory AND weight=1) <> 2
    THEN RAISE EXCEPTION 'Unexpected profile mapping'; END IF;
  IF (SELECT count(*) FROM profile_rules WHERE profile='ai-static@1.0.0') <> 3 OR
    (SELECT count(*) FROM profile_rules WHERE profile='ai-static@1.0.0'
      AND mandatory AND critical AND weight=1
      AND (procedure_id,control_id,framework_id,version,original_id) IN
      (('agent-tools','AI-01','owasp.llm','2025','LLM06'),
       ('skill-permissions','AI-02','nist.sp.800-53','5.2.0','AC-6'),
       ('mcp-transport','AI-03','mcp','2025-11-25','Streamable HTTP'))) <> 3
    OR NOT EXISTS (SELECT FROM frameworks WHERE id='nist.nice' AND version='2.2.0')
    THEN RAISE EXCEPTION 'Unexpected AI profile mapping'; END IF;
  FOREACH role_name IN ARRAY ARRAY['ucap_worker','ucap_api','ucap_bootstrap'] LOOP
    FOREACH relation_name IN ARRAY ARRAY['frameworks','controls','profile_rules'] LOOP
      IF has_table_privilege(role_name,relation_name,'INSERT,UPDATE,DELETE,TRUNCATE')
        OR has_any_column_privilege(role_name,relation_name,'INSERT,UPDATE')
        THEN RAISE EXCEPTION 'Service can modify framework data'; END IF;
    END LOOP;
  END LOOP;
  BEGIN
    INSERT INTO frameworks SELECT source.*;
    RAISE EXCEPTION 'Duplicate version accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  INSERT INTO frameworks VALUES(source.id,'test-only',source.publisher,source.publication_month,
    source.source_uri,source.license_uri,source.sha256);
  BEGIN
    UPDATE profile_rules SET version='test-only' WHERE profile='fixture@1.0.0';
    RAISE EXCEPTION 'Mapping crossed framework versions';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
END $$;
ROLLBACK;
