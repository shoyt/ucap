-- Scope is selected by the trusted fixture catalog, never by target declarations.
ALTER TABLE assessments DROP CONSTRAINT assessments_profile_check;
ALTER TABLE assessments ADD CONSTRAINT assessments_profile_check
 CHECK (profile IN ('fixture@1.0.0','ai-static@1.0.0'));

INSERT INTO frameworks(id,version,publisher,publication_month,source_uri,license_uri,sha256) VALUES
 ('owasp.llm','2025','OWASP','2024-11-01',
 'https://genai.owasp.org/llmrisk/llm062025-excessive-agency/',
 'https://genai.owasp.org/','c29dde4076c6061a3a15634ff7fd7f0561f6c95c14fe65333a8a349d8e1c77af'),
 ('nist.sp.800-53','5.2.0','NIST','2026-10-01',
 'https://raw.githubusercontent.com/usnistgov/oscal-content/main/nist.gov/SP800-53/rev5/json/NIST_SP-800-53_rev5_catalog.json',
 'https://www.nist.gov/copyrights-disclaimers','64ca6b4161de51ab6af098a7d101d326f14c95e1abf721396cd8a049e8115eeb'),
 ('mcp','2025-11-25','Model Context Protocol','2025-11-01',
 'https://modelcontextprotocol.io/specification/2025-11-25/basic/transports',
 'https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/LICENSE','c9ce36cf406eca6178b7ec0a3de7d1487f2d187ddba13239e03d1e578956e18b'),
 ('nist.nice','2.2.0','NIST','2026-04-01',
 'https://csrc.nist.gov/csrc/media/Projects/cprt/documents/nice/v2-2-0_nf_components.json',
 'https://www.nist.gov/copyrights-disclaimers','3ad1d9d7e0d6b32895cb569f86c3bc05af2937a68e96eab4d1c9b3d9fa6e575e');
INSERT INTO controls VALUES
 ('owasp.llm','2025','LLM06','Excessive agency through unnecessary tools.'),
 ('nist.sp.800-53','5.2.0','AC-6','Limit access to what is needed for assigned work.'),
 ('mcp','2025-11-25','Streamable HTTP','Validate Origin and prefer loopback for local services.');
INSERT INTO profile_rules VALUES
 ('ai-static@1.0.0','agent-tools','AI-01',1,true,true,
 'Limit the summarizer to the read tool.','owasp.llm','2025','LLM06',
 'A write tool exceeds this task.','Tool enforcement and model behavior untested.','UCAP interpretation'),
 ('ai-static@1.0.0','skill-permissions','AI-02',1,true,true,
 'Declare only read permission for the summary skill.','nist.sp.800-53','5.2.0','AC-6',
 'The task needs no write or wildcard grant.','Effective privileges untested.','UCAP interpretation'),
 ('ai-static@1.0.0','mcp-transport','AI-03',1,true,true,
 'Declare loopback binding and Origin validation for local Streamable HTTP.','mcp','2025-11-25','Streamable HTTP',
 'Local policy requires both the recommended binding and required Origin validation.',
 'No server started or HTTP behavior tested.','UCAP interpretation');
