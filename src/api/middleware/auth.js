const crypto = require('crypto');
const {pool} = require('../../lib/db');

const auth = async (req, res, next)=>{
    try{
        const authbearer = req.headers.authorization;
        if(!authbearer || !authbearer.startsWith('Bearer ') || authbearer.split(' ').length !== 2){
            return res.status(401).json({
                error: 'authorisation header is required'
            })
        }
        const apikey = authbearer.split(' ')[1];

        if(!apikey){
            return res.status(401).json({
                error: 'api key is required'
            })
        }
        const hashedkey = crypto.createHash('sha256').update(apikey).digest('hex');
        const result = await pool.query('select id ,name from accounts where api_key_hash = $1', [hashedkey]);
        if(result.rows.length === 0){
            return res.status(401).json({
                error: 'invalid api key'
            })
        }
        req.account = result.rows[0];
        next();
    }
    catch(err){
        console.error(err);
        res.status(500).json({
            error: 'internal server error'
        })
    }
}

module.exports = auth;