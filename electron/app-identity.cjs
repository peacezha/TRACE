const path = require('node:path');
function resolveDesktopIdentity({appData}) { return {displayName:'TRACE Lab',runtimeName:'TRACE Lab',userData:path.join(appData,'TRACE Lab'),legacy:false,migrated:false}; }
module.exports={resolveDesktopIdentity,migrateDesktopProfile:resolveDesktopIdentity};
